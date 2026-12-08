import "server-only";
import { prisma } from "@/lib/db";
import { parseTeeSheet } from "@/lib/domain/tee-sheet";
import { golfRegister, golfTermsFor, inClubWords } from "@/lib/domain/golf-terms";
import { DEMO_MONEY, demoContestWinner, demoCostSharers } from "@/lib/domain/demo-money";

/**
 * THE DEMO CLUB'S MONEY, WRITTEN (Ajay, 2026-12-08). What is offered is `domain/demo-money.ts`; this puts it on the
 * demo's two tournaments as rows a club's own presses would leave — a skins pot with its entrants, contests, the
 * field's and the groups' side games, the shared costs — and writes NO result. Every figure a page shows is worked
 * out when the page is read, from the cards, by the functions a club's money goes through (`moneyFor`, `gameNets`,
 * `skinsPotFor`), so it is re-derived on every read and after every replay. The one thing decided here is who won a
 * contest, because no card records it, and that is read off the cards too (`demoContestWinner`).
 *
 * IT ONLY EVER WRITES THE DEMO: the tournament is read back with `organization: { isDemo: true }` whoever called,
 * and a tournament that is not the demo's is refused before anything is written (`DEMO_MONEY_NOT_DEMO`).
 *
 * ONCE: a tournament that already carries any money row is left exactly as it is, so the replay can ask every new
 * day (`ensureDemoMoney`) and a demo built before it had money is given it, while a built one is never doubled. All
 * of it is written in one transaction, so it is never half there.
 */

/** Said when the tournament is not one of the demo club's. Nothing has been written. */
export const DEMO_MONEY_NOT_DEMO = "Only the demo club's own tournaments are given the demo's money, so nothing was written.";

export type DemoMoneyResult = "offered" | "already offered";

export async function offerDemoMoney(input: { eventId: string; which: "finished" | "today" }): Promise<DemoMoneyResult> {
  const event = await prisma.event.findFirst({
    where: { id: input.eventId, organization: { isDemo: true } },
    select: {
      id: true,
      organization: { select: { country: true, golfTerms: true } },
      stages: { orderBy: { position: "asc" }, select: { id: true, teeSheet: true } },
      players: { orderBy: { seed: "asc" }, select: { id: true, handicap: true } },
    },
  });
  if (!event) throw new Error(DEMO_MONEY_NOT_DEMO);

  const eventId = event.id;
  const held = await Promise.all([
    prisma.skinsPot.count({ where: { eventId } }),
    prisma.contest.count({ where: { eventId } }),
    prisma.sideGame.count({ where: { eventId } }),
    prisma.expense.count({ where: { eventId } }),
  ]);
  if (held.some((n) => n > 0)) return "already offered";

  const offer = DEMO_MONEY[input.which];
  const words = golfTermsFor(golfRegister(event.organization.country, event.organization.golfTerms));
  const fieldIds = event.players.map((p) => p.id);
  const stageAt = (round: number) => event.stages[round];

  // Who won each decided contest, read off that round's cards before anything is written.
  const winners = new Map<number, string | null>();
  for (const [i, c] of offer.contests.entries()) {
    const stage = stageAt(c.round);
    if (!c.decided || !stage) continue;
    const cards = await prisma.scorecard.findMany({ where: { eventId, stageId: stage.id }, select: { playerId: true, strokes: true } });
    const handicapOf = new Map(event.players.map((p) => [p.id, p.handicap]));
    winners.set(
      i,
      demoContestWinner(
        cards.map((card) => ({ playerId: card.playerId, handicap: handicapOf.get(card.playerId) ?? 0, strokes: JSON.parse(card.strokes) as (number | null)[] })),
        c.hole,
      ),
    );
  }

  const by = "The committee";
  await prisma.$transaction(
    async (tx) => {
      await tx.event.update({ where: { id: eventId }, data: { moneyMode: offer.moneyMode, reportAmounts: offer.reportAmounts } });
      for (const s of offer.skins) {
        const stage = stageAt(s.round);
        if (!stage) continue;
        await tx.skinsPot.create({
          data: {
            eventId,
            stageId: stage.id,
            net: s.net,
            scope: "full",
            groupKey: "",
            buyInCents: s.buyInCents,
            entrants: { create: fieldIds.map((playerId) => ({ playerId, confirmed: true })) },
          },
        });
      }
      for (const [i, c] of offer.contests.entries()) {
        const stage = stageAt(c.round);
        if (!stage) continue;
        const winner = winners.get(i) ?? null;
        await tx.contest.create({
          data: {
            eventId,
            stageId: stage.id,
            kind: c.kind,
            name: c.name,
            hole: c.hole,
            buyInCents: c.buyInCents,
            // Everybody in the field is in unless they said otherwise, as a club's closest to the pin runs.
            entryMode: "opt-out",
            createdBy: by,
            ...(winner ? { entrants: { create: [{ playerId: winner, won: true, confirmed: true }] } } : {}),
          },
        });
      }
      for (const g of offer.games) {
        const stage = stageAt(g.round);
        if (!stage) continue;
        // A group's game is offered to that group (`potAudience`), the field's to the field: everyone in it is in.
        await tx.sideGame.create({
          data: { eventId, stageId: stage.id, kind: g.kind, groupKey: g.group, buyInCents: g.buyInCents, entryMode: "opt-out", createdBy: by },
        });
      }
      for (const cost of offer.costs) {
        const stage = cost.round === null ? null : stageAt(cost.round);
        const groups = (parseTeeSheet((stage ?? stageAt(0))?.teeSheet ?? "")?.groups ?? []).map((g) => ({ name: g.name, playerIds: g.playerIds }));
        const sharers = demoCostSharers(cost.sharedBy, fieldIds, groups);
        const paidBy = fieldIds[cost.paidBy];
        if (sharers.length === 0 || !paidBy) continue;
        await tx.expense.create({
          data: {
            eventId,
            stageId: stage?.id ?? "",
            description: inClubWords(cost.description, words),
            category: cost.category,
            // The bill: what each paid, times how many shared it.
            amountCents: cost.eachCents * sharers.length,
            paidBy,
            createdBy: by,
            shares: { create: sharers.map((playerId) => ({ playerId, weight: 1 })) },
          },
        });
      }
    },
    { timeout: 30_000 },
  );
  return "offered";
}

/**
 * GIVE BOTH DEMO TOURNAMENTS THEIR MONEY IF THEY HAVE NONE — the replay's new day. Found by the club's id AND the
 * mark; a tournament that already has its money is left alone (`offerDemoMoney` answers "already offered").
 */
export async function ensureDemoMoney(orgId: string, tokens: { today: string; finished: string }): Promise<void> {
  const events = await prisma.event.findMany({
    where: { organizationId: orgId, organization: { isDemo: true }, shareToken: { in: [tokens.today, tokens.finished] } },
    select: { id: true, shareToken: true },
  });
  for (const e of events) {
    await offerDemoMoney({ eventId: e.id, which: e.shareToken === tokens.finished ? "finished" : "today" });
  }
}
