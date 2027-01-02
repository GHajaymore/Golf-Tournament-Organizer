import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * WHOEVER SET A CASUAL ROUND UP TICKS "THIS ROUND IS FINISHED", AND THE SKINS ARE PAID ON THE HOLES THAT WERE PLAYED. On
 * real rows, through the app's own doors (design of 2 Jan 2027; Golf Product Lead, Golf Pro and Treasurer, 2 Jan 2027; QA 96.5
 * and 97.2). Written before the build, from the design and the rulings, by somebody who has not read the build.
 *
 * THE DOORS: `setRoundClosed(round, true)` is the tick, `setRoundClosed(round, false)` the untick, both pressed as the host.
 * `savePlayMatchCard` and `savePlayMatchHoles` are a friend's phone on the round code. Nothing here writes `closedAt` itself.
 * WHAT IS READ: the round's own row (`roundMoneyFor`), the round's money card as its screen is handed it (`casualMoney`), the
 * settle-up (`moneyFor`), and the three pages drawn to their words (`a-pot-waits-rows.ts`).
 * WHAT IS NOT HERE: whether the tick is DRAWN, to whom, and how many presses it takes. That is a screen's answer and is the
 * browser's (`e2e/a-casual-round-is-finished-by-its-host.spec.ts`). Who may press is in
 * `who-may-finish-a-casual-round.audit.test.ts`; a payment recorded before an untick is in
 * `a-payment-recorded-on-a-finished-round.audit.test.ts`. The organizer's printed report is not read here.
 *
 * THE GAME. "$9 skins" is a $9.00 STAKE each into one pot, shared by the skins WON. A skin is a hole won outright by the low
 * score among those who holed out; a hole tied among them carries to the next; a lone scorer takes the hole with any carry
 * (ruling of 6 Dec 2026). Once the round is finished a blank is no score, and a hole nobody scored is no skin. Par 4 on every
 * hole, everybody scratch, gross: a 3 beats a 4. Every sum below is by hand, from the stakes and the cards.
 *
 * R1. TWO WHO STOP AFTER 15 (Golf's acceptance 1). Holes 1 to 10 won in turn, Ann the odd ones; Ann wins 11 to 15: 5 up with 3
 *     to play, won 5 and 3. Nobody scores 16, 17 or 18. Skins: Ann 5 + 5 = 10, Bea 5. Fifteen skins, nothing carried.
 *       pot 2 x 9.00 = 18.00          a skin 18.00 / 15 = 1.20
 *       Ann 10 x 1.20 = 12.00 - 9.00 = +3.00        Bea 5 x 1.20 = 6.00 - 9.00 = -3.00        (+3.00 - 3.00 = 0)
 *     One handover: Bea pays Ann $3.00. With $10.00 on the match, which Ann won: Bea pays Ann 3.00 + 10.00 = $13.00.
 *     NOT +$1.00: that is 18.00 shared over the 18 holes of the course, with $3.00 left for nobody.
 *     The holes are even (nobody has a score on a hole somebody else scored), so the tick asks nothing: one press.
 *
 * R2. THE FORGOTTEN HOLES (acceptance 2), each side in turn. The cards of R1, and one player has 4, 4, 4 on 16 to 18 where the
 *     other has nothing. The first press finishes nothing and asks, naming the player and the holes, with no figure in it.
 *     Asked and answered yes, the lone scorer takes those three holes:
 *       Bea blank: Ann 10 + 3 = 13, Bea 5. 18 skins at 1.00. Ann 13.00 - 9.00 = +4.00, Bea 5.00 - 9.00 = -4.00.
 *       Ann blank: Ann 10, Bea 5 + 3 = 8. 18 skins at 1.00. Ann 10.00 - 9.00 = +1.00, Bea 8.00 - 9.00 = -1.00.
 *
 * R3. UNTICKED (acceptance 3). The round of R1, finished and then opened: nobody has a figure, the card prints no handover
 *     and not "Everyone's square", the pot is said to wait again, and a phone on the code scores hole 16. While it was
 *     finished the same phone was refused, in the words for two friends (acceptance 4), and the card was not written.
 *
 * R5. FOUR WHO STOP AFTER 15 (acceptance 5), a casual round of stroke cards. Ann has the only 3 on holes 1 to 6, Bea on 7 to
 *     10, Cat on 11 to 13, Dot on 14 and 15. Skins 6, 4, 3, 2: fifteen. Pot 4 x 9.00 = 36.00, a skin 36.00 / 15 = 2.40.
 *       Ann 14.40 - 9.00 = +5.40    Bea 9.60 - 9.00 = +0.60    Cat 7.20 - 9.00 = -1.80    Dot 4.80 - 9.00 = -4.20    (sum 0)
 *     NOT by players: 36.00 / 4 each would leave everybody at nothing.
 *
 * R6. NO CARDS (acceptance 6). The match of R1 kept by who won each hole, with no stroke anywhere, $9 skins and $10 on the
 *     match. No stroke, so no skin can be won. The press asks, in its own sentence. Finished: every skins stake goes back
 *     (9.00 - 9.00 = 0 each), and the match bet stands: Bea pays Ann $10.00, and that is the only handover.
 *
 * R7. A BLANK IN THE MIDDLE (Golf Pro). The cards of R1, and Bea picked up on the 7th after conceding it: no score there, and
 *     Ann has her 3. The question names hole 7 and no other (16 to 18 are even: nobody scored them). Finished, Ann is the lone
 *     scorer on 7, which she had won anyway: 10 and 5, +$3.00 and -$3.00.
 *
 * R8. A CARRY INTO A BLANK HOLE (Golf Pro). Hole 6 is halved in 4s, so its skin carries to the 7th, where Ann has a 4 and Bea
 *     no score. The match: Ann wins 1, 3, 5, 7, 9, 12, 13, 14, 15 (nine), Bea 2, 4, 8, 10, 11 (five), the 6th halved: 3 up
 *     after 14, 4 up after 15 with 3 to play, won 4 and 3. Skins: Ann's single holes 1, 3, 5, 9, 12, 13, 14, 15 are 8, and
 *     the 7th with the carry is 2: 10. Bea 2, 4, 8, 10, 11: 5. Fifteen skins at 1.20: Ann +3.00, Bea -3.00.
 *       The carry lost: 14 skins, Ann 9 x 18.00 / 14 = 11.57, +2.57. The 7th given to nobody and carried to Bea's 8th:
 *       Ann 8, Bea 7, Ann 9.60 - 9.00 = +0.60. Neither is +3.00.
 *
 * R9. THREE IN, ONE BLANK (Golf Pro), a casual round of stroke cards. Ann has the only 3 on 1 to 6 and on 13 to 15; Bea on 8
 *     and on 16 to 18; Cat on 9 to 12, and Cat has no score on the 7th, where Ann and Bea both have 4. Of those who scored
 *     the 7th it is tied, so it carries; Bea's 8th takes two. Ann 6 + 3 = 9, Bea 2 + 3 = 5, Cat 4: eighteen skins.
 *       pot 3 x 9.00 = 27.00, a skin 1.50.   Ann 13.50 - 9.00 = +4.50   Bea 7.50 - 9.00 = -1.50   Cat 6.00 - 9.00 = -3.00
 *     The question says "and others have", not a name: the hole goes to the low score among those who scored it.
 *
 * R10. ONE SIDE'S STROKES ONLY (QA 97.2, point 2). A match kept on stroke cards where Ann has 4, 4, 4 on holes 1 to 3, Bea has
 *     no score at all, and no hole of the match has a result. The press asks, naming Bea and holes 1, 2 and 3. Answered yes,
 *     Ann is the lone scorer on three holes and takes the three skins there are: 18.00 - 9.00 = +9.00, Bea -9.00.
 *     Whether the HOST IS OFFERED the tick on this round is the browser's row of the same name.
 *
 * R11. EVERY HOLE TIED (Golf Pro). Both 4 on holes 1 to 15. No skin is won. The holes are even: one press, no question, and
 *     every stake goes back: nobody pays anybody.
 *
 * R12. A LEVEL MATCH, THEN THE PRESS (QA 97.2, point 4, a cell of the grid nobody read). All 18 holes in, won in turn: nine
 *     each, the match all square; $9 skins and $10 on the match. Skins 9 and 9 of 18: 9.00 each, less 9.00: nothing. A halved
 *     match pays nothing. So whatever a level casual match is owed, nobody has a figure before or after the press, and the
 *     pot, every hole in, does not wait.
 *
 * R13. A FINISHED ROUND AT ITS EXPIRY (QA 97.2, point 4). Today's rule, stated so that a change to it is seen: a finished
 *     round that is not kept goes about a day after its last score like any other, its recorded payments with it. Whether
 *     finishing should say "Keep it" beside the handover is a question out to Golf and the Treasurer, and is not judged here.
 *
 * R15. TWO SKINS GAMES ON ONE ROUND (main session, 2 Jan 2027): the set-up's own, and a second between two friends under a
 *     name of its own. The press asks of both together, in one question.
 *       (a) Ann v Bea in both games, Bea with no score on 16 to 18 where Ann has: Bea is named ONCE, with the holes once.
 *           Answered yes, each pot is 18.00 and pays as R2's: Ann +4.00 in each, +8.00 in all; Bea -8.00.
 *       (b) Four on stroke cards. Ann and Bea have 4s on holes 1 to 3; Cat and Dot have no score at all. The set-up's game is
 *           all four; the second is Cat's and Dot's own. The first game has scores, so the question never says nobody has a
 *           score in this round: it names Cat and Dot as short on 1, 2 and 3, and then says one game has no score.
 *
 * R14. NINE HOLES, PLAYED AS THE BACK NINE (main session, 2 Jan 2027). The card on screen numbers its holes 10 to 18, so the
 *     question names them so. Ann wins the 10th, 12th, 14th, 15th and 16th, Bea the 11th and 13th: 3 up with 2 to play, won
 *     3 and 2. Ann has 4s on the 17th and 18th and Bea has no score there. The question names holes 17 and 18, never 8 and 9.
 *     Answered yes: Ann 5 + 2 = 7 skins, Bea 2, nine in all. 18.00 / 9 = 2.00. Ann 14.00 - 9.00 = +5.00, Bea 4.00 - 9.00 = -5.00.
 *
 * R17 to R20 (QA 100.1 and 100.3, 2 Jan 2027; written after the build, with the doors read). A match 1 up after 15, $10.00 on it.
 *     R17. Singles on stroke cards; Bea, 1 down, concedes at the desk (`forfeitMatch`). One press, no question about the match:
 *          skins 8 and 7 of 15 at 1.20 are +0.60 and -0.60, and the match is Ann's: Bea pays Ann 0.60 + 10.00 = $10.60.
 *          Then a 4 and a 3 saved on the 16th: the card is level, the concession stands, skins 8 each of 16 pay nothing: $10.00.
 *     R18. Two matches not decided, the stake on one: the words for several, once. Nobody wins: 10.00 - 10.00 = 0.
 *     R19. No skins. Finished, the stake goes back and everyone is square; unticked, it waits again and the press asks again.
 *     R20. A four-ball on stroke cards. A side's concession is REFUSED at the desk today and nothing is written; the press asks
 *          the one-match words; answered yes, 10.00 - 10.00 = 0.00 each. The 29 Jan change turns the row: the leaders are paid.
 *
 * TourneyHQ calculates and records money. It never moves it.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-casual-round-is-finished-by-its-host.audit.test.ts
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
import { deleteIfStillDue } from "@/lib/services/round-sweep";
import { finishPressRows, NOBODY_IN_ONE_GAME, type FinishRound } from "./a-finish-press-rows";
import { lastWordWithNoWait, potWaitsRows, readOf } from "./a-pot-waits-rows";
import { moneyClub } from "./money-fixture";

const TAG = "zz-finish-press";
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
/** The sentence a game that waits is said in, everywhere (`money-layout.ts`). */
const A_GAME_WAITS = stillToSettle([], true);
/** The casual round's own refusal of a friend's score on a finished round (UI/UX Lead, 2 Jan 2027). It names nobody. */
const FINISHED_BY_THE_HOST = "Whoever set this round up has finished it, so nothing was saved. If a score is missing or wrong, tell them.";
/** The question where no stroke is anywhere (Golf Product Lead and Golf Pro, 2 Jan 2027). */
const NOBODY_SCORED = "No skins game in this round has a score on its holes, so every skins stake goes back. Finish anyway?";

/** R1's match, and each side's card of it: a 3 on a hole won, a 4 on a hole lost or halved, nothing on a hole with no result. */
const AFTER_15 = "ABABABABABAAAAA...";
const cardsOf = (holes: string) => ({
  Ann: [...holes].map((won) => (won === "." ? "." : won === "A" ? "3" : "4")).join(""),
  Bea: [...holes].map((won) => (won === "." ? "." : won === "B" ? "3" : "4")).join(""),
});
/** The card with these holes (1 to 18) written as given. */
const withHoles = (card: string, holes: readonly number[], as: string) => [...card].map((cell, i) => (holes.includes(i + 1) ? as : cell)).join("");
const BASE = cardsOf(AFTER_15);

const holesInWords = (holes: readonly number[]) => (holes.length === 1 ? `hole ${holes[0]}` : `holes ${holes.slice(0, -1).join(", ")} and ${holes[holes.length - 1]}`);
/**
 * THE QUESTION, as ruled (Golf Pro, 2 Jan 2027): "Bea has no score on holes 16, 17 and 18, and Ann has. Finished like this,
 * Bea cannot win a skin on those holes. If Bea played them, enter the scores first. Finish anyway?" With three or more in the
 * pot "and others have" stands where the name stood. ("Her scores" in the ruling is "the scores" on screen: the app does not
 * know who is her.) The ruling gives the sentence for several holes; for one hole the row takes the singular too. It ends
 * the answer.
 */
function asks(short: string, holes: readonly number[], others: "Ann has" | "Bea has" | "others have"): RegExp {
  return new RegExp(
    `${short} has no score on ${holesInWords(holes)}, and ${others}\\. Finished like this, ${short} cannot win a skin on (those holes|that hole)\\. ` +
      `If ${short} played (them|it), enter the scores? first\\. Finish anyway\\?$`,
  );
}

/** The first press asked: nothing finished, nothing in the record, no figure anybody's, and the question says no amount. */
async function askedAndNothingDone(r: FinishRound, answer: Awaited<ReturnType<typeof rows.finish>>, question: RegExp | string, stood: Record<string, number> = {}): Promise<void> {
  expect(answer.ok, `the press finished the round without asking: ${JSON.stringify(answer)}`).toBe(false);
  expect(answer.needsUnsignedConfirm, `the press did not ask: ${JSON.stringify(answer)}`).toBe(true);
  const said = rows.bare(answer.error ?? "");
  if (typeof question === "string") expect(said).toBe(question);
  else expect(said).toMatch(question);
  expect(said, "a figure in the question: the amount can still change").not.toMatch(/\$|\d\.\d\d/);
  expect(await rows.closedAt(r), "the round was finished by a press that only asked").toBeNull();
  expect(await rows.record(r), "a line was written to the record by a press that only asked").toEqual([]);
  expect((await rows.stands(r)).standing, "a figure was given by a press that only asked").toEqual(stood);
}

/** One press, nothing asked, and the round is finished. */
async function finishedInOnePress(r: FinishRound): Promise<void> {
  const answer = await rows.finish(r);
  expect(answer, "the holes are even, and the press asked or refused").toMatchObject({ ok: true });
  expect(await rows.closedAt(r), "the press answered ok and the round is not finished").not.toBeNull();
}

describe("R1 (acceptance 1 and 8): two who stop after 15, skins 10 to 5", () => {
  it("before the press: nobody has a figure, and the round's card, the pots, Money and the ledger all say a game waits and print no result", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, cards: BASE });
    expect((await rows.stands(r)).standing, "a figure of the skins while three holes could still be played").toEqual({});
    const card = await rows.moneyCard(r);
    expect(card.handovers, "a handover while three holes could still be played").toEqual([]);
    expect(card.square, "the round's card prints Everyone's square while the skins wait").toBe(false);
    expect(card.waits, "the round's card does not say that a game waits").toBe(A_GAME_WAITS);
    const { pots, money, ledger } = await drawn.pages(r);
    expect(lastWordWithNoWait(pots), pots).toEqual([]);
    expect(lastWordWithNoWait(money), money).toEqual([]);
    expect(lastWordWithNoWait(ledger), ledger).toEqual([]);
    expect([readOf(pots).waits.length > 0, readOf(money).waits.length > 0, readOf(ledger).waits.length > 0], "each page says in words that a game waits").toEqual([true, true, true]);
  }, LONG);

  it("one press, nothing asked: Bea pays Ann $3.00 at $1.20 a skin, on the round's card, the pots, Money and the ledger, and nothing waits", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, cards: BASE });
    await finishedInOnePress(r);
    const after = await rows.stands(r);
    expect(after.standing, "18.00 over 15 skins is 1.20: Ann 10 x 1.20 less 9.00, Bea 5 x 1.20 less 9.00").toEqual({ Ann: 300, Bea: -300 });
    expect([after.final, after.potWaits], "the round is finished: final, and its pot does not wait").toEqual([true, false]);
    const card = await rows.moneyCard(r);
    expect(card.handovers).toEqual(["Bea pays Ann $3.00"]);
    expect([card.square, card.waits], "the finished round's card still says square, or that a game waits").toEqual([false, ""]);
    expect(await rows.settleUp(r)).toEqual({ gamesWait: false, lines: ["Bea>Ann 300 waits 0"], stands: { Ann: [300, 0], Bea: [-300, 0] } });
    const { pots, money, ledger } = await drawn.pages(r);
    expect(pots, pots).toContain("You're up on this round +$3.00");
    expect(money, money).toContain("You're owed $3.00");
    expect(ledger, ledger).toContain("$3.00 over 1 handover");
    expect([readOf(pots).waits, readOf(money).waits, readOf(ledger).waits], "a page still says something waits").toEqual([[], [], []]);
    expect(pots, "the pot was shared over holes nobody played").not.toContain("+$1.00");
  }, LONG);

  it("with $10 on the match as well: one press, and Bea pays Ann $13.00", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, cards: BASE, matchBet: true });
    await finishedInOnePress(r);
    expect((await rows.stands(r)).standing, "3.00 of skins and 10.00 for the match").toEqual({ Ann: 1300, Bea: -1300 });
    expect((await rows.moneyCard(r)).handovers).toEqual(["Bea pays Ann $13.00"]);
  }, LONG);
});

describe("R2 (acceptance 2): one player has no score on holes the other has scored", () => {
  it("Bea blank on 16 to 18 where Ann has scored: the first press asks, naming Bea and the holes, and finishes nothing; asked and answered, Ann +$4.00", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, cards: { Ann: withHoles(BASE.Ann, [16, 17, 18], "4"), Bea: BASE.Bea } });
    await askedAndNothingDone(r, await rows.finish(r), asks("Bea", [16, 17, 18], "Ann has"));
    expect(await rows.finish(r, true), "asked, and answered yes").toMatchObject({ ok: true });
    expect(await rows.closedAt(r)).not.toBeNull();
    expect((await rows.stands(r)).standing, "Ann 10 and the three she alone scored, 13 of 18 skins at 1.00, less 9.00").toEqual({ Ann: 400, Bea: -400 });
    expect((await rows.moneyCard(r)).handovers).toEqual(["Bea pays Ann $4.00"]);
  }, LONG);

  it("Ann blank on 16 to 18 where Bea has scored: the question names Ann, and answered yes it is Ann +$1.00", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, cards: { Ann: BASE.Ann, Bea: withHoles(BASE.Bea, [16, 17, 18], "4") } });
    await askedAndNothingDone(r, await rows.finish(r), asks("Ann", [16, 17, 18], "Bea has"));
    expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    expect((await rows.stands(r)).standing, "Bea 5 and the three she alone scored, 8 of 18 skins at 1.00; Ann 10.00 less 9.00").toEqual({ Ann: 100, Bea: -100 });
    expect((await rows.moneyCard(r)).handovers).toEqual(["Bea pays Ann $1.00"]);
  }, LONG);

  it("a yes that is not the boolean true is no answer: the question is asked again and nothing is finished", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, cards: { Ann: withHoles(BASE.Ann, [16, 17, 18], "4"), Bea: BASE.Bea } });
    for (const sent of ["true", 1, {}]) await askedAndNothingDone(r, await rows.finish(r, sent), asks("Bea", [16, 17, 18], "Ann has"));
  }, LONG);
});

describe("R3 (acceptance 3 and 4): finished, then unticked", () => {
  it("CONTROL: on the open round a phone on the code has its card taken", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, cards: BASE });
    expect(await rows.codeCard(r, "Bea", withHoles(BASE.Bea, [16], "3")), "fixture: the open round refused a friend on the code").toMatchObject({ ok: true });
    expect(JSON.parse((await rows.storedCards(r)).B)[15], "fixture: hole 16 was not stored").toBe(3);
  }, LONG);

  it("while it is finished a friend's score is refused in the words for two friends, and the card is not written", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, cards: BASE });
    await finishedInOnePress(r);
    const kept = await rows.storedCards(r);
    const answer = await rows.codeCard(r, "Bea", withHoles(BASE.Bea, [16], "3"));
    expect(answer, "the finished round took a friend's score").toMatchObject({ ok: false });
    expect((answer as { error?: string }).error).toBe(FINISHED_BY_THE_HOST);
    expect(await rows.storedCards(r), "a refused score changed the card").toEqual(kept);
  }, LONG);

  it("unticked: nobody has a figure, the card prints no handover and not square, the pot waits again, and the code phone scores hole 16", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, cards: BASE });
    await finishedInOnePress(r);
    expect((await rows.moneyCard(r)).handovers, "fixture: finished, the skins were paid").toEqual(["Bea pays Ann $3.00"]);

    expect(await rows.untick(r), "the untick asked or refused").toMatchObject({ ok: true });
    expect(await rows.closedAt(r), "the untick answered ok and the round is still finished").toBeNull();
    const opened = await rows.stands(r);
    expect(opened.standing, "the figure of a finish that was taken back is still given").toEqual({});
    const card = await rows.moneyCard(r);
    expect(card.handovers, "the handover is still printed on a round that is open again").toEqual([]);
    expect(card.square, "the card prints Everyone's square on a round whose skins wait again").toBe(false);
    expect(card.waits, "the card does not say again that a game waits").toBe(A_GAME_WAITS);
    const settle = await rows.settleUp(r);
    expect([settle.gamesWait, settle.lines], "the pot is not among the games that wait, or a line is still asked").toEqual([true, []]);

    expect(await rows.codeCard(r, "Bea", withHoles(BASE.Bea, [16], "3")), "the round is open again and a friend on the code is still refused").toMatchObject({ ok: true });
    expect(JSON.parse((await rows.storedCards(r)).B)[15], "hole 16 was not stored").toBe(3);
  }, LONG);
});

describe("R5 (acceptance 5): four who stop after 15, skins 6, 4, 3 and 2", () => {
  it("one press: +$5.40, +$0.60, -$1.80 and -$4.20 at $2.40 a skin, to the cent, summing to nothing", async () => {
    const r = await rows.casualStroke({
      Ann: "333333444444444...",
      Bea: "444444333344444...",
      Cat: "444444444433344...",
      Dot: "444444444444433...",
    });
    expect((await rows.stands(r)).standing, "a figure while three holes could still be played").toEqual({});
    await finishedInOnePress(r);
    const { standing } = await rows.stands(r);
    expect(standing, "36.00 over 15 skins is 2.40: 6, 4, 3 and 2 skins, each less 9.00").toEqual({ Ann: 540, Bea: 60, Cat: -180, Dot: -420 });
    expect(Object.values(standing).reduce((sum, cents) => sum + cents, 0), "money only changes hands").toBe(0);
    const settle = await rows.settleUp(r);
    expect(settle.gamesWait, "the round is finished and a game still waits").toBe(false);
    expect(settle.lines.reduce((sum, line) => sum + Number(line.split(" ")[1]), 0), "what changes hands is what the two who are down owe: 1.80 + 4.20").toBe(600);
  }, LONG);
});

describe("R6 (acceptance 6): a match kept by who won each hole, with no stroke anywhere, and skins on it", () => {
  it("the press asks in its own sentence; answered yes, every skins stake goes back and the match bet stands: Bea pays Ann $10.00", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, matchBet: true });
    // The match itself is over, 5 and 3, so its $10.00 stands before the press and after it; only the skins wait.
    await askedAndNothingDone(r, await rows.finish(r), NOBODY_SCORED, { Ann: 1000, Bea: -1000 });
    expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    expect((await rows.stands(r)).standing, "no skin was won, so 9.00 back each; the match at 10.00 is Ann's").toEqual({ Ann: 1000, Bea: -1000 });
    const card = await rows.moneyCard(r);
    expect(card.handovers, "somebody is named as owing skins, or the match bet is not printed").toEqual(["Bea pays Ann $10.00"]);
    expect(card.waits, "the finished round still says a game waits").toBe("");
  }, LONG);
});

describe("R7 and R8: a blank that is not at the end of the round", () => {
  it("R7: Bea has no score on the 7th: the question names hole 7 and no other; answered yes, Ann +$3.00", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, cards: { Ann: BASE.Ann, Bea: withHoles(BASE.Bea, [7], ".") } });
    const answer = await rows.finish(r);
    await askedAndNothingDone(r, answer, asks("Bea", [7], "Ann has"));
    expect(rows.bare(answer.error ?? ""), "a hole nobody scored is named as Bea's to enter").not.toMatch(/\b1[678]\b/);
    expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    expect((await rows.stands(r)).standing, "Ann is the lone scorer on the 7th, which was hers: 10 and 5 of 15 skins at 1.20").toEqual({ Ann: 300, Bea: -300 });
  }, LONG);

  it("R8: the 6th is halved and carries into the 7th, where Bea has no score: answered yes, Ann takes the hole and the carry, +$3.00", async () => {
    const holes = "ABABAHABABBAAAA...";
    const made = cardsOf(holes);
    expect([made.Ann[5], made.Bea[5], made.Ann[6]], "fixture: the 6th is halved in 4s, and Ann has a 3 on the 7th").toEqual(["4", "4", "3"]);
    const r = await rows.casualMatch({ holes, cards: { Ann: made.Ann, Bea: withHoles(made.Bea, [7], ".") } });
    await askedAndNothingDone(r, await rows.finish(r), asks("Bea", [7], "Ann has"));
    expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    expect((await rows.stands(r)).standing, "Ann 8 single holes and the 7th with the carry: 10. Bea 5. 15 skins at 1.20, each less 9.00").toEqual({ Ann: 300, Bea: -300 });
    expect((await rows.moneyCard(r)).handovers).toEqual(["Bea pays Ann $3.00"]);
  }, LONG);
});

describe("R9: three in the pot, and one has no score on a hole the other two scored", () => {
  it("the question says others have, not a name; answered yes, the tied 7th carries to Bea's 8th: +$4.50, -$1.50, -$3.00", async () => {
    const r = await rows.casualStroke({
      Ann: "333333444444333444",
      Bea: "444444434444444333",
      Cat: "444444.43333444444",
    });
    await askedAndNothingDone(r, await rows.finish(r), asks("Cat", [7], "others have"));
    expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    const { standing } = await rows.stands(r);
    expect(standing, "27.00 over 18 skins is 1.50: Ann 9, Bea 5 (the 8th takes two), Cat 4, each less 9.00").toEqual({ Ann: 450, Bea: -150, Cat: -300 });
    expect(Object.values(standing).reduce((sum, cents) => sum + cents, 0), "money only changes hands").toBe(0);
  }, LONG);
});

describe("R10 (QA 97.2, point 2): a match on stroke cards where one side only has strokes, and no hole has a result", () => {
  it("the press asks, naming Bea and holes 1, 2 and 3; answered yes, Ann takes the three skins there are: +$9.00", async () => {
    const r = await rows.casualMatch({ holes: "..................", cards: { Ann: "444...............", Bea: ".................." } });
    expect(JSON.parse(await rows.storedHoles(r)).filter((hole: unknown) => hole !== null), "fixture: a hole of the match has a result").toEqual([]);
    await askedAndNothingDone(r, await rows.finish(r), asks("Bea", [1, 2, 3], "Ann has"));
    expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    expect((await rows.stands(r)).standing, "three skins, all Ann's as the lone scorer: 18.00 less 9.00").toEqual({ Ann: 900, Bea: -900 });
  }, LONG);
});

describe("R14: nine holes played as the back nine", () => {
  it("the question names the holes as the card numbers them, 17 and 18; answered yes, Ann +$5.00 at $2.00 a skin", async () => {
    const r = await rows.casualMatch({ holes: "ABABAAA..", cards: { Ann: "343433344", Bea: "4343444.." }, nine: "back" });
    const answer = await rows.finish(r);
    await askedAndNothingDone(r, answer, asks("Bea", [17, 18], "Ann has"));
    expect(rows.bare(answer.error ?? ""), "the holes are named by their place on the card, not by their number on the course").not.toMatch(/\b[89]\b/);
    expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    expect((await rows.stands(r)).standing, "Ann 5 and the two she alone scored, 7 of 9 skins at 2.00, less 9.00; Bea 2 x 2.00 less 9.00").toEqual({ Ann: 500, Bea: -500 });
  }, LONG);
});

describe("R15: two skins games on one round, asked of together", () => {
  it("(a) short in both games: Bea is named once, with holes 16, 17 and 18 once; answered yes, Ann +$4.00 in each game", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, cards: { Ann: withHoles(BASE.Ann, [16, 17, 18], "4"), Bea: BASE.Bea } });
    await rows.secondGame(r, ["Ann", "Bea"], "Our two");
    const answer = await rows.finish(r);
    await askedAndNothingDone(r, answer, asks("Bea", [16, 17, 18], "Ann has"));
    const said = rows.bare(answer.error ?? "");
    expect(said.split("has no score").length - 1, `somebody short in two games is named twice: ${said}`).toBe(1);
    expect(said.split("16, 17 and 18").length - 1, `the holes are listed twice: ${said}`).toBe(1);
    expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    expect((await rows.stands(r)).standing, "two pots of 18.00, each 13 skins to 5 at 1.00: +4.00 and +4.00").toEqual({ Ann: 800, Bea: -800 });
  }, LONG);

  it("(b) no score in the second game while the first has scores: never 'No skins game in this round has a score'; Cat and Dot are named as short, and one game is said to have no score", async () => {
    const r = await rows.casualStroke({ Ann: "444...............", Bea: "444...............", Cat: "..................", Dot: ".................." });
    await rows.secondGame(r, ["Cat", "Dot"], "Our two");
    const answer = await rows.finish(r);
    expect([answer.ok, answer.needsUnsignedConfirm], `the press did not ask: ${JSON.stringify(answer)}`).toEqual([false, true]);
    const said = rows.bare(answer.error ?? "");
    expect(said, "one game has scores, and the question says none has").not.toContain("No skins game in this round");
    for (const short of ["Cat", "Dot"]) expect(said, `${short} has no score where Ann and Bea have, and is not named`).toMatch(new RegExp(`${short}\\b[^.]*no score on holes 1, 2 and 3`));
    expect(said).toContain(NOBODY_IN_ONE_GAME);
    expect(said.indexOf(NOBODY_IN_ONE_GAME), "the game with no score is said before the people who are short").toBeGreaterThan(said.indexOf("no score on holes"));
    expect(said, said).toMatch(/Finish anyway\?$/);
    expect(await rows.closedAt(r), "the round was finished by a press that only asked").toBeNull();
  }, LONG);
});

describe("R11: every hole scored by both and every one tied", () => {
  it("one press, no question: no skin was won, every stake goes back, and nobody pays anybody", async () => {
    const r = await rows.casualMatch({ holes: "HHHHHHHHHHHHHHH...", cards: { Ann: "444444444444444...", Bea: "444444444444444..." } });
    await finishedInOnePress(r);
    expect((await rows.stands(r)).standing, "a stake did not come back").toEqual({});
    const settle = await rows.settleUp(r);
    expect([settle.gamesWait, settle.lines]).toEqual([false, []]);
    expect((await rows.moneyCard(r)).handovers).toEqual([]);
  }, LONG);
});

/** The Golf Product Lead's words for one match not decided with a stake on it (2 Jan 2027), whole. */
const NOT_DECIDED =
  "1 match is not decided. Finished like this, nobody wins it: a stake on the match goes back, and a Nassau pays only the nines already won. " +
  "If one side gave it up, record that first. Finish anyway?";

describe("R16 (Golf Product Lead, 2 Jan 2027): stopped after 15 with the match not decided", () => {
  // Ann wins 8 holes and Bea 7: Ann is 1 up with three to play. Fifteen skins of the 18.00 pot at 1.20: 9.60 and 8.40, less 9.00 each.
  const ONE_UP = "ABABABABABABABA...";

  it("skins only, 1 up: one press and no question, for finishing takes nothing from anybody", async () => {
    const r = await rows.casualMatch({ holes: ONE_UP, cards: cardsOf(ONE_UP) });
    await finishedInOnePress(r);
    expect((await rows.stands(r)).standing).toEqual({ Ann: 60, Bea: -60 });
  }, LONG);

  it("$10.00 on the match, 1 up: the press asks in the friends' own words; answered yes, the stake goes back and the skins alone pay", async () => {
    const r = await rows.casualMatch({ holes: ONE_UP, cards: cardsOf(ONE_UP), matchBet: true });
    await askedAndNothingDone(r, await rows.finish(r), NOT_DECIDED);
    expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    expect((await rows.stands(r)).standing, "1 up with three to play is not a win: the 10.00 is nobody's").toEqual({ Ann: 60, Bea: -60 });
    expect((await rows.moneyCard(r)).waits, "the finished round still says a game waits").toBe("");
  }, LONG);

  it("$10.00 on the match, all square: the same words, and nobody pays anybody", async () => {
    const level = "ABABABABABABABH...";
    const r = await rows.casualMatch({ holes: level, cards: cardsOf(level), matchBet: true });
    await askedAndNothingDone(r, await rows.finish(r), NOT_DECIDED);
    expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    expect((await rows.stands(r)).standing).toEqual({});
  }, LONG);

  it("a $10.00 Nassau, the front nine won by Ann and the match level: the same words; only the front is paid", async () => {
    // Front: Ann 3, Bea 2, 1 up: 10.00 to Ann. Back: Bea 1 up after 15, not decided. Skins: Ann wins holes 1 to 3, three; Bea wins 4 and 5
    // and then the 10th with the four tied holes before it, seven. 18.00 / 10 = 1.80: Ann 5.40 - 9.00 = -3.60. In all Ann +6.40.
    const holes = "AAABBHHHHBHHHHH...";
    const r = await rows.casualMatch({ holes, cards: cardsOf(holes) });
    await r.e.game(r.stageId, "nassau");
    // While the match is open the round's line has no result: the front nine is said there as settled so far, and not as where anybody stands.
    await askedAndNothingDone(r, await rows.finish(r), NOT_DECIDED);
    expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    expect((await rows.stands(r)).standing, "the back nine or the match was paid to somebody").toEqual({ Ann: 640, Bea: -640 });
  }, LONG);

  it("CONTROL: $10.00 on a match already won 5 and 3: one press, no question, and the match is paid beside the skins", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, cards: BASE, matchBet: true });
    await finishedInOnePress(r);
    expect((await rows.stands(r)).standing, "3.00 of skins and 10.00 on the match").toEqual({ Ann: 1300, Bea: -1300 });
  }, LONG);
});

/** Ann wins 8 of the first fifteen holes and Bea 7: 1 up with three to play, and nothing on 16 to 18. */
const ONE_UP_15 = "ABABABABABABABA...";
/** The same question for several matches (Golf Product Lead, 2 Jan 2027, as corrected), whole. */
const TWO_NOT_DECIDED =
  "2 matches are not decided. Finished like this, nobody wins them: a stake on a match goes back, and a Nassau pays only the nines already won. " +
  "If one side gave it up, record that first. Finish anyway?";
/** What the desk answers a side of two that concedes outside a cup, today (`forfeitMatch`). */
const A_SIDE_CANNOT_CONCEDE =
  "A team can't be recorded as forfeiting yet — team results aren't aggregated, so it wouldn't count for anything. Enter the concession as a match result instead.";

describe("R17 (acceptance 6 as corrected; QA 100.3): singles on stroke cards, $10.00 on the match, and the trailing side's concession recorded at the desk", () => {
  it("Bea concedes 1 down after 15, then the press: nothing is asked about the match, and Bea pays Ann $10.60", async () => {
    const r = await rows.casualMatch({ holes: ONE_UP_15, cards: cardsOf(ONE_UP_15), matchBet: true });
    expect(await rows.concede(r, r.e.id.Bea), "the desk refused a player's concession").toMatchObject({ ok: true });
    expect(await rows.concededBy(r), "the desk answered ok and the match's row names nobody").toBe(r.e.id.Bea);
    expect((await rows.record(r)).some((line) => line.includes("match.forfeit")), "the concession is not in the record").toBe(true);
    await finishedInOnePress(r);
    // Skins: fifteen, 18.00 / 15 = 1.20. Ann 8 x 1.20 = 9.60 - 9.00 = +0.60, Bea 7 x 1.20 = 8.40 - 9.00 = -0.60. The match was given up: +10.00 to Ann.
    expect((await rows.stands(r)).standing, "0.60 of skins, and the 10.00 of a match the other side gave up").toEqual({ Ann: 1060, Bea: -1060 });
    expect((await rows.moneyCard(r)).handovers).toEqual(["Bea pays Ann $10.60"]);
  }, LONG);

  it("a card saved after the concession does not take it off: the 16th makes the card level, and Bea still pays Ann the $10.00", async () => {
    const made = cardsOf(ONE_UP_15);
    const r = await rows.casualMatch({ holes: ONE_UP_15, cards: made, matchBet: true });
    expect(await rows.concede(r, r.e.id.Bea)).toMatchObject({ ok: true });
    expect(await rows.codeCard(r, "Ann", withHoles(made.Ann, [16], "4")), "Ann's phone was refused after the concession").toMatchObject({ ok: true });
    expect(await rows.codeCard(r, "Bea", withHoles(made.Bea, [16], "3")), "Bea's phone was refused after the concession").toMatchObject({ ok: true });
    expect(JSON.parse(await rows.storedHoles(r))[15], "fixture: the 16th was not worked from the two cards").toBe("B");
    expect(await rows.concededBy(r), "a card saved after the concession took it off").toBe(r.e.id.Bea);
    await finishedInOnePress(r);
    // Level on the card after 16, and given up all the same. Skins: 8 each of sixteen, 18.00 / 16 = 1.125, so 9.00 - 9.00 = 0 each. The match: +10.00 to Ann.
    expect((await rows.stands(r)).standing, "the card is level, and the match was Bea's to give up").toEqual({ Ann: 1000, Bea: -1000 });
    expect((await rows.moneyCard(r)).handovers).toEqual(["Bea pays Ann $10.00"]);
  }, LONG);
});

describe("R18 (acceptance 4): two matches not decided in one round, a stake on one of them", () => {
  it("the press asks once, in the words for several, whole; answered yes, the one stake goes back and nobody pays anybody", async () => {
    // Ann 1 up on Bea after 15 with $10.00 on it; Cat and Dot level after 15 with nothing on it. Neither is won: 10.00 - 10.00 = 0.
    const r = await rows.twoMatches([ONE_UP_15, "ABABABABABABABH..."]);
    await askedAndNothingDone(r, await rows.finish(r), TWO_NOT_DECIDED);
    expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    expect(await rows.closedAt(r), "answered yes, and the round is not finished").not.toBeNull();
    expect((await rows.stands(r)).standing, "a match that was not won paid somebody").toEqual({});
    expect((await rows.moneyCard(r)).handovers).toEqual([]);
  }, LONG);
});

describe("R19 (acceptance 8, for a stake): finished with the stake gone back, then unticked", () => {
  it("the stake waits again: no figure, no handover and not square on the round's card, a game waits in the settle-up, and the press asks again", async () => {
    // $10.00 on the match and no skins. 1 up after 15 is not a win, so finished the stake goes back: 10.00 - 10.00 = 0, and everyone is square.
    const r = await rows.casualMatch({ holes: ONE_UP_15, cards: cardsOf(ONE_UP_15), matchBet: true, skins: false });
    await askedAndNothingDone(r, await rows.finish(r), NOT_DECIDED);
    expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    const done = await rows.moneyCard(r);
    expect([done.final, done.handovers, done.square], "fixture: finished, the stake went back and everyone is square").toEqual([true, [], true]);
    expect((await rows.settleUp(r)).gamesWait, "fixture: the round is finished and a game still waits").toBe(false);

    expect(await rows.untick(r), "the untick asked or refused").toMatchObject({ ok: true });
    expect(await rows.closedAt(r), "the untick answered ok and the round is still finished").toBeNull();
    expect((await rows.stands(r)).standing, "a figure on a match that is out again").toEqual({});
    // The match is out again, so the round's card is not final: it prints no handover and not "Everyone's square". That a game waits is the settle-up's to say.
    const card = await rows.moneyCard(r);
    expect([card.final, card.handovers, card.square], "the card of a round that is open again still reads as finished and square").toEqual([false, [], false]);
    const settle = await rows.settleUp(r);
    expect([settle.gamesWait, settle.lines], "the stake is not among the games that wait, or a line is asked").toEqual([true, []]);
    const again = await rows.finish(r);
    expect([again.ok, again.needsUnsignedConfirm, rows.bare(again.error ?? "")], "the press no longer asks about the match").toEqual([false, true, NOT_DECIDED]);
  }, LONG);
});

describe("R20 (QA 100.1; acceptance 5): a casual four-ball kept on stroke cards, $10.00 a player on the match, 1 up after 15", () => {
  // TODAY a side of two cannot concede outside a cup (MODERATE; Golf, 2 Jan 2027, correction 2). THE 29 JAN CHANGE TURNS THIS ROW: the
  // concession is taken, the press asks nothing about the match, and the leading side is paid 10.00 a player, to the cent.
  it("the trailing side's concession is refused at the desk and nothing is recorded; the press asks the one-match words, naming nobody; answered yes, every stake goes back", async () => {
    // Ann's 3s win the odd holes and Cat's the even, Bea and Dot 4s: Ann and Bea 8 holes to 7, 1 up with three to play. Not won: 10.00 - 10.00 = 0.00 each.
    const fours = "444444444444444...";
    const made = cardsOf(ONE_UP_15);
    const r = await rows.casualPairs({ holes: ONE_UP_15, cards: { Ann: made.Ann, Bea: fours, Cat: made.Bea, Dot: fours } });
    expect(await rows.keptBy(r), "fixture: the four-ball is not kept on stroke cards").toBe("cards");
    const refused = await rows.concede(r, r.sides[1]);
    expect([refused.ok, refused.error], "the desk took a side's concession: this row turns with the 29 Jan change").toEqual([false, A_SIDE_CANNOT_CONCEDE]);
    expect(await rows.concededBy(r), "a refused concession was written").toBe("");
    const asked = await rows.finish(r);
    await askedAndNothingDone(r, asked, NOT_DECIDED);
    expect(rows.bare(asked.error ?? ""), "the question names a player or a side").not.toMatch(/Ann|Bea|Cat|Dot|side \d/);
    expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    expect(await rows.closedAt(r), "answered yes, and the round is not finished").not.toBeNull();
    expect((await rows.stands(r)).standing, "a match that was not won paid a side").toEqual({});
    expect((await rows.settleUp(r)).lines).toEqual([]);
    expect((await rows.moneyCard(r)).handovers).toEqual([]);
  }, LONG);
});

describe("R12 (QA 97.2, point 4): a casual match level after 18, every hole in, then the press", () => {
  it("nobody has a figure before or after it, and the row does not say its pot waits", async () => {
    const holes = "ABABABABABABABABAB";
    const r = await rows.casualMatch({ holes, cards: cardsOf(holes), matchBet: true });
    const before = await rows.stands(r);
    expect(before.standing, "9 skins each of 18 is 9.00 back each, and a level match pays nothing").toEqual({});
    const answer = await rows.finish(r);
    // Whether a level casual match is asked about is not ruled; if it is, it is answered yes.
    if (!answer.ok && answer.needsUnsignedConfirm) expect(await rows.finish(r, true)).toMatchObject({ ok: true });
    else expect(answer).toMatchObject({ ok: true });
    const after = await rows.stands(r);
    expect(after.standing, `a figure from a level match and level skins (final ${after.final})`).toEqual({});
    expect(after.potWaits, "every hole is in, and the row says its pot waits").toBe(false);
    expect((await rows.moneyCard(r)).handovers).toEqual([]);
  }, LONG);
});

describe("R13 (QA 97.2, point 4): a finished round at its expiry, as the rule stands today", () => {
  it("not kept: it goes with its handover and its recorded payment, like any other round", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, cards: BASE });
    await finishedInOnePress(r);
    expect(await rows.paid(r, "Bea", "Ann", 300), "fixture: Bea's $3.00 is recorded").toEqual({ ok: true });
    await prisma.event.update({ where: { id: r.e.eventId }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    expect(await deleteIfStillDue(r.e.eventId), "a finished round is no longer deleted at its expiry: say so in the design, and on the screen").toBe(true);
    expect(await prisma.event.count({ where: { id: r.e.eventId } })).toBe(0);
    expect(await prisma.settlement.count({ where: { eventId: r.e.eventId } }), "a payment row outlived its round").toBe(0);
  }, LONG);

  it("CONTROL: kept, it is not deleted, and the payment is still in the record", async () => {
    const r = await rows.casualMatch({ holes: AFTER_15, cards: BASE });
    await finishedInOnePress(r);
    expect(await rows.paid(r, "Bea", "Ann", 300)).toEqual({ ok: true });
    await prisma.event.update({ where: { id: r.e.eventId }, data: { expiresAt: null } });
    expect(await deleteIfStillDue(r.e.eventId)).toBe(false);
    expect(await prisma.settlement.count({ where: { eventId: r.e.eventId } })).toBe(1);
  }, LONG);
});
