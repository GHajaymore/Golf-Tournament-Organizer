import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * A SETTLE-UP THAT IS PRINTED AS OWED IS THE LAST WORD, on real rows (QA, 27 Dec 2026, 94.5, finding 1).
 *
 * The question: do the casual round's settle-up (`casualMoney`: `handovers` and `positions`) and the event report's
 * settle-up (`eventReport`: `settleUp` and `standing`, the organizer's copy) print, as owed, money that can still change?
 * The rule is `money-layout.ts`: final only, never live. Asked the same way of both prints: read the print, record the
 * result that was waiting, read again. A figure printed before must not be one the later result changes, unless the print
 * said it was not final. Each row says what it found; none of them is written to come out one way.
 *
 * WHAT A PRINT SAYS IS NOT FINAL
 *   the round's screen   `final` false (it prints "Who pays whom shows here when ..." and no figure), or the sentence about
 *                        a game that waits (`gamesNotWorkedOut`: net skins that cannot be worked out, or `stillToSettle`).
 *   the report           `moneyPending`: "Side games settle when the last card is in.", or the contests still to be decided.
 *
 * WHICH SITUATIONS THE APP'S OWN DOORS MAKE (read from the code, 2 Jan 2027)
 *   A casual match with skins, the match won before the 18th. The quick round's own set-up (`actions/match-setup.ts`,
 *     `planMatch`): Match Play with Skins is a Round Robin round kept on gross cards (`domain/quick-match.ts`, `stageType`
 *     and `scoreInput`). A second game, "the match", is added on the round's money screen (`saveSideGame`). Each card is
 *     saved by `savePlayMatchCard` (`actions/play.ts`) through `writeMatchSideCard` (`services/match-side-card.ts`), and a
 *     hole after the match is won is taken like any other. The round's own card reads final once every match is over and
 *     everybody has started (`roundMoneyFor`); the skins pot waits for every hole of every card (`skinsPotFor`).
 *   A payment recorded and then a hole taken off a casual card. `recordSettlement` (`actions/expenses.ts`), then a save of
 *     the card with the hole blank: nobody signs a casual card, so it is never locked.
 *   A tournament's contest still open beside a pot that has paid. `addContest` and `setContestWinners`
 *     (`actions/contests.ts`), the round closed by `setRoundClosed`.
 *   NOT MADE BY ANY SCREEN: a staked contest on a casual round. The round's money screen mounts the games with
 *     `contestsApply={false}` (`components/money/GroupGames.tsx`) and Prizes mounts the field's games for a tournament only.
 *     `addContest` itself does not refuse a casual round, and the money has a branch for one (`contestStatesFor`), so the
 *     last `describe` pins what is read there today and asserts nothing more. With every card in, such a contest is never
 *     waiting: the last hole in is its close, and unnamed it reads "nobody won".
 *
 * WORKED BY HAND, from the stakes. Par 4 on every hole, everybody scratch, gross.
 *
 *   THE FOUR (stroke play). $10 each in the round's skins, a $40 pot. Ann's 3 beats three 4s on every hole: 18 skins, all
 *     hers. Ann takes 40 less her 10: +30. Bea, Cat and Dot: -10 each. Three payments of $10.00 to Ann.
 *     Bea has paid Ann $4 of her $10: Ann +26, Bea -6. Bea pays Ann $6.00; Cat and Dot $10.00 each.
 *     Bea's 18th taken off: the pot pays nothing. Ann holds Bea's $4, so the ledger reads Ann -4, Bea +4.
 *     With a $5 contest everybody is in, a $20 pot, and Bea named: Bea +15, the others -5.
 *       Ann 30 - 5 = +25, Bea -10 + 15 = +5, Cat and Dot -10 - 5 = -15. $30.00 changes hands in all.
 *
 *   THE MATCH (Ann v Bea). Holes 1 to 10 are won in turn, Ann the odd ones; Ann wins 11 to 15. After 14 she is 4 up with 4
 *     to play, after 15 she is 5 up with 3 to play: won 5 and 3. Nobody has played 16, 17 or 18 yet.
 *     "The match" at $10: Bea pays Ann $10.00.
 *     Skins at $9 each, an $18 pot, no hole halved, so no carry: after 15 holes Ann has 10 and Bea 5, and three are to come.
 *     Bea then wins 16, 17 and 18: Ann 10 skins, Bea 8, eighteen in all, so $1 a skin. Ann $10 less her $9: +1. Bea -1.
 *     Skins alone: Bea pays Ann $1.00. With the match: Ann +11, Bea pays Ann $11.00.
 *
 * TourneyHQ calculates and records money. It never moves it.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-settle-up-print-is-the-last-word.audit.test.ts
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (f: unknown) => f }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })), headers: vi.fn(async () => new Map()) }));
vi.mock("@/lib/auth", () => ({ getSession: async () => null }));

import { PrismaClient } from "@prisma/client";
import { stillToSettle } from "@/lib/domain/money-layout";
import { casualMoney } from "@/lib/services/casual-round";
import { eventReport } from "@/lib/services/event-report";
import { moneyFor, roundMoneyFor } from "@/lib/services/expenses";
import { LEVEL, moneyClub, WHO, type MoneyEvent, type Who } from "./money-fixture";

const TAG = "zz-settle-up-prints";
const prisma = new PrismaClient();
const club = moneyClub(prisma, TAG);
beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

const LONG = 60_000;
const MINUS = "\u2212";
const THREES: (number | null)[] = new Array(18).fill(3);
const BEA_18TH_OFF: (number | null)[] = [...LEVEL.slice(0, 17), null];
const PIN = `${TAG} nearest the pin`;
/** A name or a sentence without the fixture's mark. */
const bare = (words: string) => words.split(`${TAG} `).join("");

/** What a screen prints of the settle-up: whether it says it is the last word, its payments, and each person's figure. */
interface Print {
  final: boolean;
  lines: string[];
  stands: Record<string, string>;
}
const NOTHING_PRINTED: Print = { final: false, lines: [], stands: {} };

/** The casual round's own screen, and its money page: both read `casualMoney`. */
async function onTheRound(e: MoneyEvent): Promise<Print> {
  const cash = await casualMoney(e.eventId, e.email("Ann"));
  return {
    final: cash.final && cash.gamesNotWorkedOut === "",
    lines: cash.handovers.map(bare).sort(),
    stands: Object.fromEntries(cash.positions.map((p) => [bare(p.name), p.text])),
  };
}

/** What it says over the payments of a round that is final while a game of it is not. */
const saysItWaits = async (e: MoneyEvent) => (await casualMoney(e.eventId, e.email("Ann"))).gamesNotWorkedOut;

/** The report, in the organizer's copy. */
async function inTheReport(e: MoneyEvent): Promise<Print> {
  const report = (await eventReport(e.eventId, { kind: "staff", email: e.email("Ann") }))!;
  return {
    final: report.moneyPending === "",
    lines: (report.settleUp?.lines ?? []).map((l) => bare(`${l.from} pays ${l.to} ${l.amount}`)).sort(),
    stands: Object.fromEntries((report.standing ?? []).map((s) => [bare(s.name), s.net])),
  };
}

/**
 * THE RULE, asked of two reads of one print: everything the first printed as the last word that the second no longer says.
 * A print with no figure for somebody says they are square ("Everyone's square."). A first print that said it was not
 * final is held to nothing.
 */
function printedThenChanged(before: Print, after: Print): string[] {
  if (!before.final) return [];
  const was = (who: string) => before.stands[who] ?? "square";
  return [
    ...before.lines.filter((line) => !after.lines.includes(line)).map((line) => `"${line}" was printed, and is not owed now`),
    ...Object.entries(after.stands)
      .filter(([who, now]) => was(who) !== now)
      .map(([who, now]) => `${who} read ${was(who)}, and reads ${now} now`),
  ];
}

const skins = (e: MoneyEvent, stageId: string, cents: number, who: readonly Who[], groupKey = "") =>
  prisma.skinsPot.create({
    data: { eventId: e.eventId, stageId, net: false, scope: "full", groupKey, buyInCents: cents, entrants: { create: who.map((w) => ({ playerId: e.id[w], confirmed: true })) } },
  });
/** A $5 contest on the round that everybody playing is in. */
const contest = async (e: MoneyEvent, stageId: string) =>
  (await prisma.contest.create({ data: { eventId: e.eventId, stageId, kind: "closest-pin", name: PIN, hole: 0, buyInCents: 500, entryMode: "opt-out", createdBy: "zz" }, select: { id: true } })).id;
/** As `setContestWinners` writes a winner of a contest everybody is in. */
const nameTheWinner = (contestId: string, playerId: string) => prisma.contestEntry.create({ data: { contestId, playerId, won: true, confirmed: true } });
const ledger = (e: MoneyEvent) => moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
/** The ledger's own list: who pays whom, the line's cents, and how many of them wait. */
const listed = (view: Awaited<ReturnType<typeof moneyFor>>) => view.transfers.map((t) => `${bare(t.fromName)}>${bare(t.toName)} ${t.cents} waits ${t.waitsCents ?? 0}`).sort();

const THREE_PAY_ANN = ["Bea pays Ann $10.00", "Cat pays Ann $10.00", "Dot pays Ann $10.00"];
const ANN_TOOK_THE_SKINS = { Ann: "+$30.00", Bea: `${MINUS}$10.00`, Cat: `${MINUS}$10.00`, Dot: `${MINUS}$10.00` };
const AND_BEA_THE_PIN = { Ann: "+$25.00", Bea: "+$5.00", Cat: `${MINUS}$15.00`, Dot: `${MINUS}$15.00` };

/** THE FOUR: a round of stroke play with every card in and $10 skins. `shape` "match" is a casual round. */
async function theFour(shape: "match" | "single", pot: { groupKey?: string } = {}) {
  const e = await club.event({ shape });
  const stageId = await e.stage();
  // A tournament's card counts once it is signed. Nobody signs a casual one.
  for (const w of WHO) await e.card(stageId, e.id[w], w === "Ann" ? THREES : LEVEL, shape === "match" ? {} : { status: "certified" });
  await skins(e, stageId, 1000, WHO, pot.groupKey ?? "");
  return { e, stageId };
}

const AFTER_15 = "ABABABABABAAAAA...";
/** One player's card of THE MATCH: a 3 on a hole won and a 4 on a hole lost. `last`: what was made on 16, 17 and 18, or nothing yet. */
const matchCard = (side: "A" | "B", last: number | null): (number | null)[] => [...[...AFTER_15.slice(0, 15)].map((won) => (won === side ? 3 : 4)), last, last, last];

/** THE MATCH: a casual match of two, kept on gross cards, won 5 and 3, with $9 skins; and $10 on the match where asked. */
async function theMatch(o: { andTheMatchBet: boolean }) {
  const e = await club.event({ shape: "match" });
  // A match is between two: the fixture's other two are not in this round.
  await prisma.player.deleteMany({ where: { id: { in: [e.id.Cat, e.id.Dot] } } });
  const { stageId, matchIds } = await e.singles([["Ann", "Bea", AFTER_15]], { scoreInput: "gross-cards" });
  const matchId = matchIds[0];
  await prisma.matchScorecard.create({ data: { eventId: e.eventId, matchId, slot: "A", strokes: JSON.stringify(matchCard("A", null)) } });
  await prisma.matchScorecard.create({ data: { eventId: e.eventId, matchId, slot: "B", strokes: JSON.stringify(matchCard("B", null)) } });
  await skins(e, stageId, 900, ["Ann", "Bea"]);
  if (o.andTheMatchBet) await e.game(stageId, "match");
  /** They play on for the skins, and Bea wins 16, 17 and 18. */
  const playIn = async () => {
    await prisma.matchScorecard.update({ where: { matchId_slot: { matchId, slot: "A" } }, data: { strokes: JSON.stringify(matchCard("A", 4)) } });
    await prisma.matchScorecard.update({ where: { matchId_slot: { matchId, slot: "B" } }, data: { strokes: JSON.stringify(matchCard("B", 3)) } });
  };
  return { e, stageId, playIn };
}

/** CONTROL for every row of THE MATCH: at the first read the match is over, and the skins pot is really waiting. */
async function theSkinsReallyWait(e: MoneyEvent, stageId: string) {
  const card = (await roundMoneyFor(e.eventId, e.email("Ann"))).rounds.find((r) => r.stageId === stageId);
  expect([card?.matchesTotal, card?.matchesOver], "fixture: the one match is over, 5 and 3").toEqual([1, 1]);
  expect((await ledger(e)).gamesWait, "fixture: the skins pot waits for 16, 17 and 18").toBe(true);
}

describe("CONTROLS: with nothing waiting, both print the whole of it", () => {
  it("a casual four with skins, every card in: three payments of $10.00 to Ann on the round's screen and in the report", async () => {
    const { e } = await theFour("match");
    const view = await ledger(e);
    expect([view.gamesWait, view.waitingContests], "fixture: nothing waits").toEqual([false, []]);
    const all: Print = { final: true, lines: THREE_PAY_ANN, stands: ANN_TOOK_THE_SKINS };
    expect(await onTheRound(e)).toEqual(all);
    expect(await inTheReport(e)).toEqual(all);
  }, LONG);

  it("a casual match played to the 18th, skins and the match: Bea pays Ann $11.00 in both", async () => {
    const { e, playIn } = await theMatch({ andTheMatchBet: true });
    await playIn();
    expect((await ledger(e)).gamesWait, "fixture: nothing waits").toBe(false);
    const all: Print = { final: true, lines: ["Bea pays Ann $11.00"], stands: { Ann: "+$11.00", Bea: `${MINUS}$11.00` } };
    expect(await onTheRound(e)).toEqual(all);
    expect(await inTheReport(e)).toEqual(all);
  }, LONG);
});

describe("1. the casual round's screen, with a game of the round still waiting", () => {
  it("skins alone, the match won 5 and 3 and three holes to come: nothing it prints as the last word is changed by those holes", async () => {
    const { e, stageId, playIn } = await theMatch({ andTheMatchBet: false });
    await theSkinsReallyWait(e, stageId);
    const before = await onTheRound(e);
    expect(await saysItWaits(e), "the round does not say that a game can still change it").toBe(stillToSettle([], true));
    await playIn();
    const after = await onTheRound(e);
    expect(await saysItWaits(e), "every hole is in, and the round says a game waits").toBe("");
    expect(after, "fixture: the three holes moved the money, by hand").toEqual({ final: true, lines: ["Bea pays Ann $1.00"], stands: { Ann: "+$1.00", Bea: `${MINUS}$1.00` } });
    expect(printedThenChanged(before, after)).toEqual([]);
  }, LONG);

  it("the match paid and the skins still waiting: no payment it prints as the last word is changed by the skins", async () => {
    const { e, stageId, playIn } = await theMatch({ andTheMatchBet: true });
    await theSkinsReallyWait(e, stageId);
    const before = await onTheRound(e);
    expect(await saysItWaits(e), "the round does not say that a game can still change it").toBe(stillToSettle([], true));
    await playIn();
    const after = await onTheRound(e);
    expect(await saysItWaits(e), "every hole is in, and the round says a game waits").toBe("");
    expect(after, "fixture: the skins moved the money, by hand").toEqual({ final: true, lines: ["Bea pays Ann $11.00"], stands: { Ann: "+$11.00", Bea: `${MINUS}$11.00` } });
    expect(printedThenChanged(before, after)).toEqual([]);
  }, LONG);
});

describe("1b. the match's $10 has been handed over and the skins still wait", () => {
  it("nobody is called square before the last hole, and Bea owes the $1.00 of the skins after it", async () => {
    const { e, stageId, playIn } = await theMatch({ andTheMatchBet: true });
    await prisma.settlement.create({ data: { eventId: e.eventId, fromPlayerId: e.id.Bea, toPlayerId: e.id.Ann, cents: 1000, recordedBy: "zz", settledAt: new Date() } });
    await theSkinsReallyWait(e, stageId);
    expect((await ledger(e)).standing.map((s) => s.netCents), "fixture: both stand at nothing for now").toEqual([0, 0]);
    expect((await onTheRound(e)).stands, "somebody reads square while the skins can still move it").toEqual({});
    expect(await saysItWaits(e)).toBe(stillToSettle([], true));
    await playIn();
    expect(await onTheRound(e)).toEqual({ final: true, lines: ["Bea pays Ann $1.00"], stands: { Ann: "+$1.00", Bea: `${MINUS}$1.00` } });
  }, LONG);
});

describe("2. the report's settle-up, the organizer's copy, with a game waiting", () => {
  it("the same casual match, the match paid and the skins waiting: nothing it prints as the last word is changed by the skins", async () => {
    const { e, stageId, playIn } = await theMatch({ andTheMatchBet: true });
    await theSkinsReallyWait(e, stageId);
    const before = await inTheReport(e);
    await playIn();
    const after = await inTheReport(e);
    expect(after, "fixture: the skins moved the money, by hand").toEqual({ final: true, lines: ["Bea pays Ann $11.00"], stands: { Ann: "+$11.00", Bea: `${MINUS}$11.00` } });
    expect(printedThenChanged(before, after)).toEqual([]);
  }, LONG);

  it("a tournament: a group's skins have paid and a staked contest is still open: no payment and no figure, and it names the contest", async () => {
    const { e, stageId } = await theFour("single", { groupKey: "Our four" });
    const pin = await contest(e, stageId);
    const view = await ledger(e);
    expect([view.gamesWait, view.waitingContests], "fixture: the contest, and only the contest, is waiting").toEqual([false, [PIN]]);
    expect(listed(view), "fixture: the skins have paid, so there is a list to hold back").toEqual(["Bea>Ann 1000 waits 0", "Cat>Ann 1000 waits 0", "Dot>Ann 1000 waits 0"]);
    const before = await inTheReport(e);
    expect(before).toEqual(NOTHING_PRINTED);
    expect((await eventReport(e.eventId, { kind: "staff", email: e.email("Ann") }))!.moneyPending).toContain(PIN);

    // The round is closed and Bea is named: the result that was waiting.
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    await nameTheWinner(pin, e.id.Bea);
    const after = await inTheReport(e);
    expect([after.final, after.stands]).toEqual([true, AND_BEA_THE_PIN]);
    const handed = after.lines.reduce((sum, line) => sum + Math.round(Number(line.split("$").pop()) * 100), 0);
    expect(handed, "Cat and Dot hand over $15.00 each").toBe(3000);
    expect(printedThenChanged(before, after)).toEqual([]);
  }, LONG);
});

describe("3. a line already part-paid, whose game goes back to not final", () => {
  it("Bea has paid $4 of her $10 and her 18th is taken off: neither prints a payment or a figure, and both print them again when it is back", async () => {
    const { e, stageId } = await theFour("match");
    await prisma.settlement.create({ data: { eventId: e.eventId, fromPlayerId: e.id.Bea, toPlayerId: e.id.Ann, cents: 400, recordedBy: "zz", settledAt: new Date(Date.now() - 60_000) } });
    const partPaid: Print = {
      final: true,
      lines: ["Bea pays Ann $6.00", "Cat pays Ann $10.00", "Dot pays Ann $10.00"],
      stands: { Ann: "+$26.00", Bea: `${MINUS}$6.00`, Cat: `${MINUS}$10.00`, Dot: `${MINUS}$10.00` },
    };
    expect(await onTheRound(e), "the round, while the skins are final").toEqual(partPaid);
    expect(await inTheReport(e), "the report, while the skins are final").toEqual(partPaid);

    await prisma.scorecard.updateMany({ where: { stageId, playerId: e.id.Bea }, data: { strokes: JSON.stringify(BEA_18TH_OFF) } });
    const view = await ledger(e);
    expect(view.gamesWait, "fixture: the skins are not final any more").toBe(true);
    expect(listed(view), "fixture: the ledger's own list now runs back along the $4").toEqual(["Ann>Bea 400 waits 400"]);
    expect(await onTheRound(e), "the round").toEqual(NOTHING_PRINTED);
    expect(await inTheReport(e), "the report").toEqual(NOTHING_PRINTED);

    await prisma.scorecard.updateMany({ where: { stageId, playerId: e.id.Bea }, data: { strokes: JSON.stringify(LEVEL) } });
    expect(await onTheRound(e), "the round, final again").toEqual(partPaid);
    expect(await inTheReport(e), "the report, final again").toEqual(partPaid);
  }, LONG);
});

/**
 * AS IT IS READ TODAY, PINNED AND NOTHING MORE. No screen puts a contest on a casual round (the note at the top), so the
 * rule is not asked here. The last hole in is this contest's close (`contestStatesFor`): unnamed it is "nobody won", every
 * stake is back and nothing waits; a winner named afterwards is paid, as after a tournament round's close (`contestState`).
 */
describe("a staked contest on a casual round with every card in: never waiting", () => {
  it("unnamed it reads nobody won and both print the skins alone; named afterwards, both print Bea's $15 as well", async () => {
    const { e, stageId } = await theFour("match");
    const pin = await contest(e, stageId);
    const view = await ledger(e);
    expect(view.contests.map((c) => c.state)).toEqual(["nobody-won"]);
    expect([view.gamesWait, view.waitingContests], "nothing waits").toEqual([false, []]);
    const skinsAlone: Print = { final: true, lines: THREE_PAY_ANN, stands: ANN_TOOK_THE_SKINS };
    expect(await onTheRound(e)).toEqual(skinsAlone);
    expect(await inTheReport(e)).toEqual(skinsAlone);

    await nameTheWinner(pin, e.id.Bea);
    expect((await onTheRound(e)).stands).toEqual(AND_BEA_THE_PIN);
    expect((await inTheReport(e)).stands).toEqual(AND_BEA_THE_PIN);
  }, LONG);
});
