import type { Prisma, PrismaClient } from "@prisma/client";
import { isPotEntryMode, potMembership } from "@/lib/domain/pot-entry";
import { contestsToConfirmAgain } from "@/lib/services/confirm-again";
import { moneyFor } from "@/lib/services/expenses";
import { LEVEL, moneyClub, WHO, type MoneyEvent } from "./money-fixture";

/**
 * TWO DESKS NAMING THE WINNER OF ONE CONTEST, ON REAL ROWS (slot 17): a throwaway club, a round, and Ambrose, Lettice and Perpetua, who
 * have each put $10 in. For `a-contest-winner-is-refused-when-the-page-is-behind` and its controls; the ruling and the shape of a press
 * are in `who-was-shown-as-the-winner.ts`. Entered in the order of the alphabet, so a sentence that names two has one order.
 */
export type Named = "Ambrose" | "Lettice" | "Perpetua";
export const THREE: readonly Named[] = ["Ambrose", "Lettice", "Perpetua"];
export const STAKE = 1000;
export const PIN = "zz nearest the pin";

export interface Answer {
  ok: boolean;
  error?: string;
  changed?: Record<string, unknown>;
}
type Door = (...args: unknown[]) => Promise<Answer>;
export type HostSession = Record<string, string>;

export interface Doors {
  setContestWinners: unknown;
  setContestEntrants: unknown;
  setPotExcluded: unknown;
}

export function winnersDesk(prisma: PrismaClient, mark: string, doors: Doors, signIn: (session: HostSession) => void) {
  const club = moneyClub(prisma, mark);

  /** A new tournament with one round and the three in its field, its secretary signed in. */
  const day = async () => {
    const e: MoneyEvent = await club.event();
    signIn({ eventId: e.eventId, email: e.email("host"), name: `${mark} host`, role: "admin", viewRole: "admin", userId: "zz", accountId: "" });
    const stageId = await e.stage();
    const id = {} as Record<Named, string>;
    for (const [i, w] of THREE.entries()) id[w] = await e.player(w, { seed: 5 + i });
    const ids = (who: readonly Named[]) => who.map((w) => id[w]);
    const nameOf = (playerId: string): string => THREE.find((w) => id[w] === playerId) ?? "somebody else";
    return {
      e, stageId, id, ids,
      /** As the club's sentences name them. */
      full: (w: Named) => `${mark} ${w}`,
      /** A contest at $10 a head: the three are in, and paid, unless `who` says otherwise; `won` are its winners already. */
      contest: async (won: readonly Named[] = [], who: readonly Named[] = THREE, over: Partial<Prisma.ContestUncheckedCreateInput> = {}): Promise<string> =>
        (
          await prisma.contest.create({
            data: {
              eventId: e.eventId, stageId, name: PIN, kind: "closest-pin", hole: 7, buyInCents: STAKE, entryMode: "opt-in",
              entrants: { create: who.map((w) => ({ playerId: id[w], confirmed: true, won: won.includes(w) })) },
              ...over,
            },
            select: { id: true },
          })
        ).id,
      /** Who has won it, as the club holds it: by name, in order. */
      winners: async (contest: string): Promise<string[]> =>
        (await prisma.contestEntry.findMany({ where: { contestId: contest, won: true }, select: { playerId: true } })).map((r) => nameOf(r.playerId)).sort(),
      /** Who is in it, and paid. */
      whoIsIn: async (contest: string): Promise<string[]> =>
        (await prisma.contestEntry.findMany({ where: { contestId: contest, confirmed: true, excluded: false }, select: { playerId: true } })).map((r) => nameOf(r.playerId)).sort(),
      /** Which of the three are in it as the app itself reads a pot, where nobody need have a row (`Everyone in the field`). */
      inThePot: async (contest: string): Promise<string[]> => {
        const { entryMode, entrants } = await prisma.contest.findUniqueOrThrow({ where: { id: contest }, include: { entrants: true } });
        const field = await prisma.player.findMany({ where: { eventId: e.eventId, status: "confirmed" }, select: { id: true } });
        const { entrants: isIn } = potMembership(isPotEntryMode(entryMode) ? entryMode : "opt-in", field.map((p) => p.id), entrants);
        return THREE.filter((w) => isIn.includes(id[w]));
      },
      /** Every row of the contest and every line the record keeps of its winner: what a refused press leaves exactly as it was. */
      written: async (contest: string) => ({
        rows: await prisma.contestEntry.findMany({ where: { contestId: contest }, orderBy: { playerId: "asc" }, select: { playerId: true, won: true, confirmed: true, excluded: true } }),
        lines: await prisma.auditLog.count({ where: { eventId: e.eventId, action: "contest.winners", matchId: contest } }),
      }),
      /** The newest line the record keeps of its winner. */
      lastLine: async (contest: string) =>
        (await prisma.auditLog.findFirst({ where: { eventId: e.eventId, action: "contest.winners", matchId: contest }, orderBy: { createdAt: "desc" }, select: { detail: true } }))?.detail,
      /** Its winner was taken back and nobody has answered yet. */
      waits: async (contest: string): Promise<boolean> => (await contestsToConfirmAgain(e.eventId)).has(contest),
      /**
       * The round closed with every card in, and what each of the three still has to be paid (or, below nought, to pay), in cents. A
       * stake ticked as paid in is in the organizer's hand already (`pot-in-hand.ts`), so a loser is square. Asked once in a row.
       */
      settled: async () => {
        for (const playerId of [...WHO.map((w) => e.id[w]), ...ids(THREE)]) await e.card(stageId, playerId, LEVEL, { status: "approved" });
        await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
        const { standing } = await moneyFor(e.eventId, "");
        return Object.fromEntries(THREE.map((w) => [w, standing.find((s) => s.playerId === id[w])?.netCents ?? 0]));
      },
    };
  };
  return {
    open: club.open,
    scrub: club.scrub,
    day,
    name: (contest: string, winnerIds: readonly string[], ...trailing: unknown[]) => (doors.setContestWinners as Door)(contest, [...winnerIds], ...trailing),
    pot: (contest: string, playerIds: readonly string[], ...trailing: unknown[]) => (doors.setContestEntrants as Door)(contest, [...playerIds], ...trailing),
    /** The chip of a pot that is `Everyone in the field`: another door, and the same untick. */
    takeOut: (contest: string, playerId: string, ...trailing: unknown[]) => (doors.setPotExcluded as Door)("contest", contest, playerId, true, ...trailing),
    /** The same chip pressed again: back in. */
    putBack: (contest: string, playerId: string, ...trailing: unknown[]) => (doors.setPotExcluded as Door)("contest", contest, playerId, false, ...trailing),
  };
}
