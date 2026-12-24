import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, ninesToKeep, ninesWaitingMoneyLine, resultOnlyColumn, type NineResult, type ResultOnly } from "@/lib/domain/result-only";
import { nassauNets } from "@/lib/domain/derived-games";
import { readResultOnly } from "@/lib/domain/result-only";
import { roundMoneyFinality, type RoundMoneyRow } from "@/lib/services/expenses";
import { RoundMoney } from "@/components/RoundMoney";

/**
 * A WAITING NINE KEEPS THE ROUND'S MONEY OPEN (Security SHOULD 3 on #1659, taken as the money rule, 9 Dec 2026).
 *
 * `money-layout.ts` asks one question: can the amount still change? A Nassau over a match entered as a Final result
 * pays the overall at once and each nine only as GIVEN; a nine nobody gave WAITS (Golf Pro ruling, 9 Dec: open round
 * or closed, never halved by the software). So the Nassau total CAN still change: zz-Ann won 2 UP at $10 a bet, and
 * her total is +$10 now and +$10, +$20 or +$30 once the nines are in (worked by hand: overall +10; each nine -10, 0
 * or +10; the winner of the eighteen cannot be behind on both nines, so the nines add nothing below 0). A round
 * whose money is called final with
 * that still open is the defect. The sink, `roundMoneyFinality`, now says not final while any such nine waits —
 * past the round's close, because the desk can still add it — and only a completed tournament, which refuses every
 * score write, ends the wait. The player's money card names what the round waits on.
 *
 * Invented players: zz-Ann (side A), zz-Bea (side B).
 */

const STAKE = 1000;

function storedRow(winner: NineResult, margin: string, nines: ResultOnly = NO_NINES) {
  const holes = marginToHoles(winner, margin, 18);
  return { stageId: "s", holes: JSON.stringify(holes), startHole: 1, scoreStatus: "confirmed", forfeitedBy: "", resultOnly: resultOnlyColumn(holes, ninesToKeep(winner, 18, nines)) };
}

const finality = (rows: ReturnType<typeof storedRow>[], opts: { nassau: boolean; roundClosed?: boolean; eventCompleted?: boolean }) =>
  roundMoneyFinality({
    // Cards are signed in a tournament, so an entered card holds the money (`cardHoldsTheMoney`); none here is merely entered.
    cardsSigned: true,
    stageId: "s",
    holeCount: 18,
    cards: [],
    matches: rows,
    eventCompleted: opts.eventCompleted ?? false,
    nassau: opts.nassau,
    roundClosed: opts.roundClosed ?? false,
  });

describe("the sink: a round's money is not final while a Final result's Nassau nine waits", () => {
  it("zz-Ann 2 UP, no nines: the overall is recorded (+$10.00) but the round is not final; the match is over", () => {
    const row = storedRow("A", "2 UP");
    const ro = readResultOnly(row);
    const nets = nassauNets({ matchId: "m", sideA: ["ann"], sideB: ["bea"], holes: JSON.parse(row.holes), resultOnly: ro, startHole: 1, ending: { concededBy: null, roundClosed: false }, stakeCents: STAKE });
    expect(nets.find((n) => n.playerId === "ann")?.netCents).toBe(1000);
    const f = finality([row], { nassau: true });
    expect([f.matchesOver, f.matchesTotal, f.matchesDone, f.ninesWaiting]).toEqual([1, 1, true, 1]);
    expect(f.final).toBe(false);
  });

  it("closing the round does not end the wait: a nine played and not reported is not a walk-in", () => {
    const f = finality([storedRow("A", "2 UP")], { nassau: true, roundClosed: true });
    expect(f.ninesWaiting).toBe(1);
    expect(f.final).toBe(false);
  });

  it("one nine given, one waiting: still waiting", () => {
    const f = finality([storedRow("A", "2 UP", { front: "B", back: null })], { nassau: true, roundClosed: true });
    expect(f.ninesWaiting).toBe(1);
    expect(f.final).toBe(false);
  });

  it("a completed tournament refuses every score write, so the amount cannot change: final", () => {
    const f = finality([storedRow("A", "2 UP")], { nassau: true, eventCompleted: true });
    expect(f.final).toBe(true);
  });

  it("both nines given: nothing waits and the round is final", () => {
    const f = finality([storedRow("A", "2 UP", { front: "B", back: "A" })], { nassau: true });
    expect(f.ninesWaiting).toBe(0);
    expect(f.final).toBe(true);
  });

  it("a phoned-in halve needs no nines (level either way): final at once", () => {
    const f = finality([storedRow("H", "")], { nassau: true });
    expect(f.ninesWaiting).toBe(0);
    expect(f.final).toBe(true);
  });

  it("the control: the same result on a round with no Nassau waits on nothing and is final", () => {
    const f = finality([storedRow("A", "2 UP")], { nassau: false });
    expect(f.ninesWaiting).toBe(0);
    expect(f.final).toBe(true);
  });
});

describe("the player's money card says what the round waits on", () => {
  const row = (over: Partial<RoundMoneyRow>): RoundMoneyRow => ({
    stageId: "s1",
    label: "Round 1",
    final: false,
    holesReturned: 0,
    holeCount: 18,
    matchesTotal: 1,
    matchesOver: 1,
    waitsForTheClose: false,
    sharedBall: false,
    yourCents: 0,
    standing: [],
    settledSoFarCents: 1000,
    settledSoFarFrom: ["nassau"],
    inDispute: false,
    ...over,
  });
  // A finished round before it, so the card draws its totals and the foot line ("Still being played").
  const done = row({ stageId: "s0", label: "Round 0", final: true, settledSoFarCents: 0, yourCents: 500, standing: [{ playerId: "ann", name: "zz-Ann", netCents: 500 }] });
  const view = (rounds: RoundMoneyRow[], anyFinal: boolean) => ({
    playerId: "ann",
    rounds,
    yourTotalCents: anyFinal ? 500 : 0,
    outingStanding: [],
    anyFinal,
    anyGame: true,
    stake: { games: 0, cents: 0 },
  });
  const LINE = "Waiting on the Nassau nines: Round 1. Its money is added here once they are in.";

  it("the only round, waiting on the nines: said, beside the overall settled so far", () => {
    const html = renderToStaticMarkup(<RoundMoney view={view([row({ ninesWaiting: 1 })], false)} />);
    expect(ninesWaitingMoneyLine(["Round 1"])).toBe(LINE);
    expect(html).toContain(LINE);
    expect(html).toMatch(/settled so far/);
  });

  it("after a finished round: named for the nines, never under \"Still being played\"", () => {
    const html = renderToStaticMarkup(<RoundMoney view={view([done, row({ ninesWaiting: 1 })], true)} />);
    expect(html).toContain(LINE);
    expect(html).not.toMatch(/Still being played/);
  });

  it("the control: a round with a match still out is still being played, and waits on no nines", () => {
    const html = renderToStaticMarkup(<RoundMoney view={view([done, row({ matchesOver: 0, ninesWaiting: 0 })], true)} />);
    expect(html).toMatch(/Still being played/);
    expect(html).not.toMatch(/Waiting on the Nassau nines/);
  });
});
