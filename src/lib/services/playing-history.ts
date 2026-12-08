import "server-only";
import { prisma } from "../db";
import type { Prisma } from "@prisma/client";
import { isLaunched } from "../domain/lifecycle-state";
import { isMatch } from "../tournament-shape";
import { storedMatchIsOver } from "../domain/match";
import { holesPlayed } from "../domain/handicap";
import { recomputeTeamMatch } from "./match-from-cards";

/** The client a step runs on: the shared one, or a transaction's, so one press can be all-or-nothing. */
type Db = Prisma.TransactionClient;

/**
 * Whether removing this person would DESTROY something.
 *
 * Lives in a service rather than in `actions/tournament.ts`, where it was
 * written, because two actions now ask it — the organizer's `removeSignup` and
 * the member's own `withdrawMyEntry` — and a `"use server"` file turns every
 * export into a public endpoint. The two must answer this identically: a member
 * who withdraws themselves after playing a round must be kept as `withdrawn`
 * exactly as the organizer would keep them, or their card is deleted by the
 * door they happened to use.
 *
 * The whole point of the soft `withdrawn` path is that a delete is
 * unrecoverable, so the question this answers has to cover everything a delete
 * takes with it — not the two tables that happened to be checked.
 *
 * It counted `Scorecard` and `Match` only, and team golf writes NEITHER: a
 * partner's card goes to `TeamScorecard`, and a team match leaves the player
 * columns empty on purpose ("the sides are teams, so the player columns stay
 * empty"). So a pairs member-guest that had already played a round took the
 * hard-delete branch. `TeamMember` cascades, so the side lost that partner and
 * `teamStandings` rebuilt the four-ball from ONE ball — a finished round
 * silently re-scored, no longer agreeing with the `Match.holes` already stored
 * for it. `TeamScorecard.playerId` has no foreign key, so their card survived
 * as a row nothing can reach or render.
 *
 * `SkinsEntry` cascades too, and it is MONEY. Four players hand over $20 each
 * and the organizer ticks them in before play; take one name out of the field
 * between then and the cards going in, and the stake row goes with them — the
 * pot silently drops from $80 to $60 and the winner is paid $20 less than the
 * cash on the table, with nothing left to show a stake ever existed. Skins is
 * the only pot where this happens: ExpenseShare, ContestEntry and SideGameEntry
 * hold `playerId` as a plain column and survive, which is why the settle-up can
 * still render "Someone no longer in the field".
 *
 * Deliberately NOT counted: `RoundAttendance`, which is an intention rather than
 * a result and would turn every player who ever ticked a box into a permanent
 * withdrawn row; and `RoundHandicap`, which is derived from the roster and
 * survives the delete as a plain column anyway.
 */
export async function hasPlayingHistory(eventId: string, playerId: string, db: Db = prisma): Promise<boolean> {
  const [cards, matches, teamCards, teamMemberships, stakes, ties] = await Promise.all([
    db.scorecard.count({ where: { eventId, playerId } }),
    db.match.count({
      where: { eventId, OR: [{ playerAId: playerId }, { playerBId: playerId }] },
    }),
    // Team golf's cards, which live in their own table.
    db.teamScorecard.count({ where: { eventId, playerId } }),
    // Being on a side at all: removing them re-scores that side's card.
    db.teamMember.count({ where: { playerId } }),
    // Money already collected. Cascades, so a delete destroys the record of it.
    db.skinsEntry.count({ where: { playerId } }),
    /**
     * TIES WON IN A KNOCKOUT, which is the fourth result table and was not
     * counted. A Bracket Stage files no Scorecard, no TeamScorecard and no
     * Match — its results are `BracketWinner` rows — so a player who had won
     * their way to a semi-final could read as having no history at all and be
     * hard DELETED rather than withdrawn.
     *
     * `winnerId` is a plain column with no relation, so the row survives the
     * delete exactly as `ExpenseShare` does, and the bracket is then left
     * naming an id that resolves to nobody. That is the same "an opponent who
     * does not exist" shape as #525, arrived at from the other direction.
     */
    db.bracketWinner.count({ where: { eventId, winnerId: playerId } }),
  ]);
  return (
    cards > 0 ||
    matches > 0 ||
    teamCards > 0 ||
    teamMemberships > 0 ||
    stakes > 0 ||
    ties > 0
  );
}

/**
 * WITHDRAWING IS NOT A REFUND — FOR A STAKE PAID BY DEFAULT TOO (2026-10-07).
 *
 * Called by both doors that withdraw a player with history, for the reason
 * `hasPlayingHistory` lives here: they must answer identically.
 *
 * An "everyone in the field" pot counts a player with no entry row as IN and
 * PAID; that is what the mode means. A withdrawal takes them out of the field,
 * and with no row there was nothing left to say they had paid: the stake
 * vanished. Walked on a casual round — Cat paid into a $10 birdie pot,
 * birdied the 3rd and left at the turn, and the money read "Cat square",
 * refunded by nobody, with the pot $10 short.
 *
 * An explicitly taken stake already survives a withdrawal (`potMembership`'s
 * "paid but gone"); this writes the default one down as taken, at the moment
 * they leave, so it becomes that same case. ONLY on rounds they have a card
 * in: a tournament entrant who withdraws before a round never put money into
 * its pot. A row that already exists — taken, owed, or opted out — is a
 * decision somebody made, and is left as it is.
 *
 * The Nassau and the match bet are left out: they are settled by the match,
 * not a pot, and have no entrant list to write to.
 */
export async function keepDefaultStakes(eventId: string, playerId: string, db: Db = prisma): Promise<void> {
  const [cards, teamCards, games] = await Promise.all([
    db.scorecard.findMany({ where: { eventId, playerId }, select: { stageId: true, strokes: true } }),
    db.teamScorecard.findMany({ where: { eventId, playerId }, select: { stageId: true, strokes: true } }),
    db.sideGame.findMany({
      where: { eventId, entryMode: "opt-out", kind: { notIn: ["nassau", "match"] } },
      select: { id: true, stageId: true, entrants: { where: { playerId }, select: { id: true } } },
    }),
  ]);
  const hasHole = (s: string) => {
    try {
      return (JSON.parse(s) as unknown[]).some((v) => v != null);
    } catch {
      return false;
    }
  };
  const playedIn = new Set([...cards, ...teamCards].filter((c) => hasHole(c.strokes)).map((c) => c.stageId));
  const toKeep = games.filter((g) => playedIn.has(g.stageId) && g.entrants.length === 0);
  if (toKeep.length === 0) return;
  await db.sideGameEntry.createMany({
    data: toKeep.map((g) => ({ sideGameId: g.id, playerId, confirmed: true })),
    skipDuplicates: true,
  });
}

/**
 * WHETHER A WITHDRAWAL NOW IS ONE OF A LAUNCHED TOURNAMENT (`withdrawEntry`'s `launched`): launched, and
 * not a casual round (which keeps its own rule). The ONE spelling, asked by the organizer's Withdraw
 * press and the member's own, so neither can hard-code `false` and delete an entry the draw holds (P26).
 */
export function launchedForWithdrawal(event: { status: string; shape: string }): boolean {
  return isLaunched(event.status) && !isMatch(event.shape);
}

/**
 * TAKING AN ENTRY OUT OF THE FIELD — the one keep path.
 *
 * `removeSignup` (the Withdraw press) and `replaceInTeeSheet` (a no-show replaced on the tee sheet) both
 * end an entry, and must answer identically: a player with history, or any confirmed entry once the
 * tournament is launched, is KEPT as `withdrawn` (their results and stakes stay on the record) and a stake
 * they hold by default in a pot they have a card in is written down as taken (`keepDefaultStakes`); only an
 * entry that never played, before launch, is deleted. `mustKeep` is for a caller that may never delete (a
 * replacement: "never delete the absentee's row"). Runs on the client it is given, so a caller's
 * transaction covers it. Returns what was done, for the audit line the caller writes.
 */
export async function withdrawEntry(
  db: Db,
  eventId: string,
  player: { id: string; status: string },
  opts: { launched: boolean; mustKeep?: boolean },
): Promise<{ played: boolean; keep: boolean }> {
  const played = await hasPlayingHistory(eventId, player.id, db);
  const keep = !!opts.mustKeep || played || (opts.launched && player.status === "confirmed");
  if (keep) {
    await db.player.update({ where: { id: player.id }, data: { status: "withdrawn" } });
    await keepDefaultStakes(eventId, player.id, db);
  } else {
    await db.player.delete({ where: { id: player.id } });
  }
  return { played, keep };
}

/**
 * A MATCH STILL BEING PLAYED IS WORKED OUT AGAIN WHEN SOMEBODY IN IT LEAVES THE FIELD, OR COMES BACK (L1,
 * 2026-12-08).
 *
 * A team match's stored holes are worked out from its cards AND from who is still in the field: a
 * partner who has left is not waited on (`MatchBall.leftTheField`, FA1d) and a shared ball is priced off
 * the partners who play (`sideHandicapFromPartners`). They were worked out only when a card was saved. So
 * the ORDER decided the result: a partner withdrawn after the last card came in left the match as it was —
 * every hole still waiting on their blank, never over, its bracket or league week stood still — while the
 * same withdrawal pressed one card earlier ended it. A door that changes the status asks this once the
 * status is WRITTEN (`disqualifyPlayer`, `reinstatePlayer`): after its transaction, never inside it, because
 * the match is worked out on the shared client (`recomputeTeamMatch`) and a transaction stays on its own
 * (`transactions-stay-on-their-own-connection.test.ts`, B146). Still owed: the Withdraw press
 * (`removeSignup`) and a tee-sheet replacement, which call `withdrawEntry` in a transaction and must ask
 * this after it.
 *
 * Only a match that has BEGUN and is NOT OVER:
 *  - a match already over, or decided by a concession (`storedMatchIsOver`), is never reopened by a later
 *    change to the field (Rule 3.2: a result decided stands; a ruling to change it is the committee's, on
 *    Score entry or the Bracket);
 *  - a match nobody has struck a ball in is ARRANGED, not played: a side that leaves before it starts
 *    gives the opponent a walkover, which the committee records, never the app (`domain/field-change.ts`).
 *
 * A singles match is not touched: its result is worked out from the two cards alone, so nobody leaving
 * changes it; a walkover there is the committee's (the same ruling). The match keeps who entered its cards
 * (`enteredBy`), because the press re-read them and wrote none. Answers how many matches were worked out.
 */
export async function rereadMatchesOf(eventId: string, playerId: string): Promise<number> {
  const sides = (await prisma.teamMember.findMany({ where: { playerId }, select: { teamId: true } })).map((m) => m.teamId);
  if (sides.length === 0) return 0;
  const matches = await prisma.match.findMany({
    where: { eventId, OR: [{ teamAId: { in: sides } }, { teamBId: { in: sides } }] },
    select: {
      id: true,
      stageId: true,
      teamAId: true,
      teamBId: true,
      holes: true,
      forfeitedBy: true,
      enteredBy: true,
      enteredById: true,
      stage: { select: { format: true, holes: true } },
    },
  });
  let reread = 0;
  for (const m of matches) {
    if (storedMatchIsOver(m)) continue;
    if (!(await matchHasBegun(m))) continue;
    try {
      await recomputeTeamMatch(eventId, m, m.stage.format, holesPlayed(m.stage.holes), { name: m.enteredBy, playerId: m.enteredById });
      reread++;
    } catch (e) {
      // A net round whose card has no stroke index is refused in those words at the next card save: the ruling
      // is never refused for it, and the match stays exactly as it was. Anything else is a fault, and is thrown.
      if (!(e instanceof Error && e.message.startsWith("This round is scored Net"))) throw e;
    }
  }
  return reread;
}

/** Whether anybody has played a stroke in this match: a hole decided, or a card with a score or a pick-up on it. */
async function matchHasBegun(m: { id: string; holes: string }): Promise<boolean> {
  const anyIn = (s: string, played: (v: unknown) => boolean) => {
    try {
      const v = JSON.parse(s) as unknown;
      return Array.isArray(v) && v.some(played);
    } catch {
      return false;
    }
  };
  if (anyIn(m.holes, (v) => v != null)) return true;
  const cards = await prisma.teamScorecard.findMany({ where: { matchId: m.id }, select: { strokes: true, pickedUp: true } });
  return cards.some((c) => anyIn(c.strokes, (v) => typeof v === "number" && v > 0) || anyIn(c.pickedUp, (v) => v === true));
}
