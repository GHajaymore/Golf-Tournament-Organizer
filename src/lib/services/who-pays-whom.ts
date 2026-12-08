import "server-only";
import { prisma } from "@/lib/db";
import type { Role } from "@/lib/roles";
import { resolveMoneyMode, type MoneyMode } from "@/lib/domain/money-mode";
import { orgProfile } from "@/lib/domain/org-profile";
import { isMatch } from "@/lib/tournament-shape";
import {
  moneyFor,
  nassauStagesIn,
  roundMoneyFor,
  type MoneyView,
  type RoundMoneyView,
  type SettlementRow,
} from "@/lib/services/expenses";
import {
  collectorWords,
  handoversShownIn,
  listState,
  mayMarkPaid,
  outingContestsOpen,
  receivedBy,
  roundFinalForTheList,
  seesEveryonesMoney,
  settleUpSentence,
  stillToComeLine,
  type Handover,
  type PersonFigure,
  type PotFigure,
  type WhoPaysWhomState,
} from "@/lib/domain/who-pays-whom";

/**
 * WHO PAYS WHOM: THE ONE FUNCTION every screen that shows the settle-up reads (golf money Phase 1, PR 2).
 *
 * It asks `moneyFor` ONCE and `roundMoneyFor` once, and works out no figure of its own: one net per person, the
 * handovers (netted into few payments, at most one fewer than the people in it, and no amount changed: `settle` is
 * greedy and NOT always the fewest: two owed $6 and $4, three owing $4, $3 and $3, takes 4 where 3 would do) and the paid records are `moneyFor`'s (`standing`, `transfers`, `settlements`), and final-only is held where
 * it always was, at the sink (`gameNets`). `who-pays-whom.audit.test.ts` holds that the handovers deep-equal
 * `moneyFor(...).transfers` and the people `moneyFor(...).standing` on the same rows, so this cannot drift from it.
 * `services/expenses.ts` is not edited by it (an arithmetic file; one line there is three rounds).
 *
 * What it adds is the GATE, in one place rather than in each caller's own spelling:
 *
 * - the STATE of the list (`listState`, rulings R1 and R13), from three queries of its own on the pot tables, because
 *   neither reader says which round holds a staked game;
 * - WHO RECEIVES WHAT (`whoSeesWhatIn`, rulings R9 and R12), applied HERE, on the server. A player of a club's default
 *   event or a kitty event receives their own figure and nothing naming anybody else: no other person's net, no
 *   handover, no other person's paid record, and each round's standing cut to their own row. Not hidden in the browser:
 *   `MoneyClient` and `RoundMoney` are client components that take their whole prop, so whatever is in the prop is in
 *   the page. The raw `MoneyView` is handed on (`ledger`) only to a viewer who reads everybody anyway.
 *
 * WHO IS LOOKING IS BUILT IN ONE PLACE, `moneyViewerOf`: a SCREEN passes the role it is showing (`viewRole`, so an
 * organizer previewing as a player is handed a player's payload), an ACTION the real one (`role`). Both arguments here are
 * required; `moneyFor`'s optional viewer is the shape that let callers differ. A public page has no session, so it cannot
 * ask at all (`who-pays-whom-has-one-reader.test.ts` refuses the import under the public routes and a hand-built viewer).
 *
 * No display NAME is passed on (F10): `canRemove` and `canEdit` are worked from the address and the role alone, because a
 * self-registered player chooses their name and a name match is no proof of who recorded a payment.
 *
 * TourneyHQ works money out and records it. It never moves it.
 */

/** Who is looking at the money: an address and whether they run the event. Built only by `moneyViewerOf`. */
export interface MoneyViewer {
  email: string;
  isStaff: boolean;
}

/**
 * THE ONLY BUILDER OF A `MoneyViewer` (F9). `at: "screen"` reads the role being shown, `at: "action"` the real one, so the
 * two spellings of "is this person staff" that R9 hangs on are written once.
 */
export function moneyViewerOf(
  session: { email: string; role: Role; viewRole: Role },
  at: "screen" | "action",
): MoneyViewer {
  const role = at === "screen" ? session.viewRole : session.role;
  return { email: session.email, isStaff: role === "admin" || role === "assistant" };
}

/**
 * THE VIEWER RULE, asked of an event (R9, R12, and S14: the mode in force when the screen is read). Exported so a reader
 * that is not yet built on `whoPaysWhom` (the tournament report's player audience) asks the same question rather than a
 * second spelling of it.
 */
export async function whoSeesWhatIn(
  eventId: string,
  viewer: MoneyViewer,
): Promise<{ seesEveryone: boolean; mode: MoneyMode; casual: boolean; collector: string }> {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: {
      moneyMode: true,
      shape: true,
      organization: { select: { moneyMode: true, kind: true, country: true, communityNoun: true } },
    },
  });
  // An event with no mode of its own follows its outfit's, and an outfit with none follows its kind (`resolveMoneyMode`).
  const mode = resolveMoneyMode({
    eventMode: event?.moneyMode,
    orgMode: event?.organization?.moneyMode,
    orgKind: event?.organization?.kind,
  });
  const casual = isMatch(event?.shape);
  const profile = orgProfile(event?.organization?.kind, event?.organization?.country, event?.organization?.communityNoun);
  return {
    seesEveryone: seesEveryonesMoney({ isStaff: viewer.isStaff, mode, casual }),
    mode,
    casual,
    collector: collectorWords({ casual, orgKind: profile.kind, orgNoun: profile.noun }),
  };
}

export interface WhoPaysWhom {
  state: WhoPaysWhomState;
  /** The rounds holding a staked game that are still to finish, by label. */
  waitingFor: string[];
  /** "Round 3 is still to come.", or "". */
  stillToCome: string;
  /** Whether this viewer reads everybody's money (staff, Split shared costs, a casual round). */
  seesEveryone: boolean;
  /** The one sentence above the list, in the outfit's own word for who collected (S15). */
  sentence: string;
  /**
   * One SIGNED figure per person, what is LEFT after paid records (owed money negative). Everybody's for a viewer who
   * reads everybody, so a payment can be capped by what the payer owes in all and the payee is owed in all; only the
   * viewer's own row otherwise. PEOPLE ONLY: the pot is never a row here (F-g); with a pot they sum to `pot.toPayOutCents`.
   */
  people: PersonFigure[];
  /** What the pot holding ticked stakes still has to pay out, on its own line. Null with no pot, and unless `seesEveryone`. */
  pot: PotFigure | null;
  /**
   * The netted payments (few, at most one fewer than the parties in it; not always the fewest), `moneyFor`'s order
   * unchanged, each end typed by `partyKindOf` ("pot" or "player"). Empty until money is known, and empty unless
   * `seesEveryone`.
   */
  handovers: Handover[];
  /** Paid records, newest first. Only those naming the viewer unless `seesEveryone`. */
  paid: SettlementRow[];
  /** The viewer's own money, when they are in the field (a player who has withdrawn keeps theirs). */
  you: null | {
    playerId: string;
    netCents: number;
    costsCents: number;
    gamesCents: number;
    /**
     * The stakes this viewer already handed in to a pot that has settled (a payment already made, A1). With the other
     * three parts it explains `netCents` exactly: costs + games + held + paid.
     */
    heldCents: number;
    paidCents: number;
    /** The viewer's own side-game lines, as `gameNets` writes them (skins only today). NOT promised to sum. */
    lines: Array<{ label: string; detail: string; cents: number }>;
    /** What those lines do not explain of `gamesCents` (Nassau, the match, contests, derived pots), for one remainder line. */
    gamesRemainderCents: number;
    /** Before a round is final: what is at stake. Never a winning. */
    stake: { games: number; cents: number };
  };
  /** How many shared costs are in the figures, and the mode in force when this was read. */
  costs: { count: number; mode: MoneyMode };
  /** The whole `MoneyView`, for the screens that still draw it whole. Null for a viewer who does not read everybody. */
  ledger: MoneyView | null;
  /** The money round by round, each round's standing cut to the viewer's own row unless `seesEveryone`. */
  rounds: RoundMoneyView;
}

export async function whoPaysWhom(args: { eventId: string; viewer: MoneyViewer }): Promise<WhoPaysWhom> {
  const { eventId, viewer } = args;
  const [rule, view, rounds, skins, contests, games, stages, event] = await Promise.all([
    whoSeesWhatIn(eventId, viewer),
    // No name (F10): who may undo a paid record or change a cost is worked from the address and the role.
    moneyFor(eventId, viewer.email, { isStaff: viewer.isStaff }),
    roundMoneyFor(eventId, viewer.email),
    // Whose pot it is decides nothing here: the club's and every group's hold their round open alike, so every groupKey.
    prisma.skinsPot.findMany({ where: { eventId, buyInCents: { gt: 0 } }, select: { stageId: true, groupKey: true } }),
    prisma.contest.findMany({ where: { eventId, buyInCents: { gt: 0 } }, select: { id: true, stageId: true } }),
    prisma.sideGame.findMany({ where: { eventId }, select: { kind: true, stageId: true, buyInCents: true, stakeNote: true } }),
    prisma.stage.findMany({ where: { eventId }, select: { id: true, closedAt: true } }),
    prisma.event.findUnique({ where: { id: eventId }, select: { status: true } }),
  ]);
  const eventCompleted = event?.status === "completed";

  /**
   * WHICH ROUNDS HOLD A GAME SOMEBODY IS PLAYING FOR (F4), asked of the three pot tables here, because neither reader says
   * it: `roundMoneyFor`'s rows carry no "holds a staked game", and its `anyGame` and `moneyFor`'s `used` both count a FREE
   * contest (and `used` leaves skins out). A stake, or a Nassau "for a pint" (read the way `gameNets` reads it).
   */
  const staked = new Set<string>(skins.map((r) => r.stageId));
  for (const g of games) if (g.kind !== "nassau" && g.buyInCents > 0) staked.add(g.stageId);
  for (const id of nassauStagesIn(games)) staked.add(id);
  const decided = new Map(view.contests.map((c) => [c.id, c.decided]));
  const contestsOn = new Map<string, { staked: number; decided: number }>();
  let outingContests = 0;
  for (const c of contests) {
    // A contest on no round (`stageId` "") is the whole event's: never "still to come", final at Completed (R13).
    if (!c.stageId) {
      outingContests += 1;
      continue;
    }
    staked.add(c.stageId);
    const n = contestsOn.get(c.stageId) ?? { staked: 0, decided: 0 };
    n.staked += 1;
    if (decided.get(c.id)) n.decided += 1;
    contestsOn.set(c.stageId, n);
  }
  const closed = new Map(stages.map((s) => [s.id, s.closedAt != null]));

  const { state, waitingFor } = listState({
    anything:
      staked.size > 0 || outingContests > 0 || view.expenses.length > 0 || view.settlements.length > 0 || view.transfers.length > 0,
    rounds: rounds.rounds.map((r) => ({
      label: r.label,
      sharedBall: r.sharedBall,
      staked: staked.has(r.stageId),
      final: roundFinalForTheList({
        cardsFinal: r.final,
        stakedContests: contestsOn.get(r.stageId)?.staked ?? 0,
        contestsDecided: contestsOn.get(r.stageId)?.decided ?? 0,
        roundClosed: (closed.get(r.stageId) ?? false) || eventCompleted,
      }),
    })),
    outingOpen: outingContestsOpen(outingContests, eventCompleted),
    costs: view.expenses.length,
    paid: view.settlements.length,
    handovers: view.transfers.length,
  });

  const me = view.playerId || rounds.playerId;
  const handovers: Handover[] = handoversShownIn(state)
    ? view.transfers.map((t) => ({
        // Each end's kind as `moneyFor` stamped it (`partyKindOf`), never a literal: the pot is a party, not a person.
        fromKind: t.fromKind,
        fromPlayerId: t.fromPlayerId,
        fromName: t.fromName,
        toKind: t.toKind,
        toPlayerId: t.toPlayerId,
        toName: t.toName,
        cents: t.cents,
        mayMarkPaid: mayMarkPaid(t, { playerId: me, isStaff: viewer.isStaff }),
      }))
    : [];

  const got = receivedBy(
    {
      people: view.standing,
      pot: view.pot,
      handovers,
      paid: view.settlements,
      rounds: rounds.rounds,
      outingStanding: rounds.outingStanding,
    },
    { playerId: me, seesEveryone: rule.seesEveryone },
  );
  const explained = view.gameLines.reduce((sum, l) => sum + l.cents, 0);

  return {
    state,
    waitingFor,
    stillToCome: state === "so-far" ? stillToComeLine(waitingFor) : "",
    seesEveryone: rule.seesEveryone,
    // A pot holding stakes changes what the lines between players mean, so the sentence is told (`held` is required).
    sentence: settleUpSentence(rule.collector, view.pot !== null),
    people: got.people,
    pot: got.pot,
    handovers: got.handovers,
    paid: got.paid,
    you: view.playerId
      ? {
          playerId: view.playerId,
          netCents: view.netCents,
          costsCents: view.expensesCents,
          gamesCents: view.gamesCents,
          heldCents: view.heldCents,
          paidCents: view.settledCents,
          lines: view.gameLines,
          gamesRemainderCents: view.gamesCents - explained,
          stake: rounds.stake,
        }
      : null,
    costs: { count: view.expenses.length, mode: rule.mode },
    ledger: rule.seesEveryone ? view : null,
    rounds: { ...rounds, rounds: got.rounds, outingStanding: got.outingStanding },
  };
}
