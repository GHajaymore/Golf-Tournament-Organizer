import "server-only";
import { prisma } from "../db";
import type { Prisma } from "@prisma/client";
import { isLaunched } from "../domain/lifecycle-state";
import { isMatch } from "../tournament-shape";
import { potAudience } from "../domain/pot-audience";
import { hasAResult, hasAStroke } from "./round-cards";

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
 * they leave, so it becomes that same case. A contest the same as a pot, and a
 * disqualification the same as a withdrawal (12 Dec 2026). ONLY on rounds they
 * PLAYED (`whoPlayed`): an entrant who withdraws before a round never put
 * money into its pot. A row that already exists — taken, owed, or opted out — is a
 * decision somebody made, and is left as it is.
 *
 * The Nassau and the match bet are left out: they are settled by the match,
 * not a pot, and have no entrant list to write to.
 */
export async function keepDefaultStakes(eventId: string, playerId: string, db: Db = prisma): Promise<void> {
  const own = { entrants: { where: { playerId }, select: { id: true } } };
  const [played, games, contests] = await Promise.all([
    whoPlayed(eventId, db),
    db.sideGame.findMany({
      where: { eventId, entryMode: "opt-out", kind: { notIn: ["nassau", "match"] } },
      select: { id: true, stageId: true, groupKey: true, ...own },
    }),
    db.contest.findMany({ where: { eventId, entryMode: "opt-out" }, select: { id: true, stageId: true, ...own } }),
  ]);
  const playedIn = (stageId: string) => played.get(stageId)?.has(playerId) ?? false;
  const unsaid = games.filter((g) => g.entrants.length === 0 && playedIn(g.stageId));
  // Another group's pot was never offered to him, so he has no stake in it to keep.
  const grouped = unsaid.some((g) => g.groupKey !== "");
  const [sheets, field] = grouped
    ? await Promise.all([
        db.stage.findMany({ where: { eventId }, select: { id: true, teeSheet: true } }),
        db.player.findMany({ where: { eventId, OR: [{ status: "confirmed" }, { id: playerId }] }, select: { id: true } }),
      ])
    : [[], []];
  const toKeep = unsaid.filter(
    (g) => g.groupKey === "" || potAudience(g.groupKey, sheets.find((s) => s.id === g.stageId)?.teeSheet ?? "", field.map((p) => p.id)).includes(playerId),
  );
  // One across the whole outing is played by anybody who played in it.
  const inAny = [...played.values()].some((ids) => ids.has(playerId));
  const contestsToKeep = contests.filter((c) => c.entrants.length === 0 && (c.stageId ? playedIn(c.stageId) : inAny));
  if (toKeep.length > 0) {
    await db.sideGameEntry.createMany({ data: toKeep.map((g) => ({ sideGameId: g.id, playerId, confirmed: true })), skipDuplicates: true });
  }
  if (contestsToKeep.length > 0) {
    await db.contestEntry.createMany({ data: contestsToKeep.map((c) => ({ contestId: c.id, playerId, confirmed: true })), skipDuplicates: true });
  }
}

/**
 * WHO HAS PLAYED EACH ROUND: a score on their own card, on a match card or on a side's card, or a hole recorded in a
 * match of theirs. Asked of a stake, never of a board: a match scored hole by hole holds no card at all, and the two who
 * played it had still paid into the closest to the pin.
 */
export async function whoPlayed(eventId: string, db: Db = prisma): Promise<Map<string, Set<string>>> {
  const [cards, sideCards, matchCards, matches, teams] = await Promise.all([
    db.scorecard.findMany({ where: { eventId }, select: { stageId: true, playerId: true, strokes: true } }),
    db.teamScorecard.findMany({ where: { eventId }, select: { stageId: true, playerId: true, strokes: true } }),
    db.matchScorecard.findMany({ where: { eventId }, select: { slot: true, strokes: true, match: { select: { stageId: true, playerAId: true, playerBId: true } } } }),
    db.match.findMany({ where: { eventId }, select: { stageId: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true, holes: true } }),
    db.team.findMany({ where: { eventId }, select: { id: true, members: { select: { playerId: true } } } }),
  ]);
  const out = new Map<string, Set<string>>();
  const say = (stageId: string, playerId: string | null) => {
    if (!stageId || !playerId) return;
    out.set(stageId, (out.get(stageId) ?? new Set()).add(playerId));
  };
  for (const c of [...cards, ...sideCards]) if (hasAStroke(c.strokes)) say(c.stageId, c.playerId);
  for (const c of matchCards) if (hasAStroke(c.strokes)) say(c.match.stageId, c.slot === "A" ? c.match.playerAId : c.match.playerBId);
  const members = new Map(teams.map((t) => [t.id, t.members.map((m) => m.playerId)]));
  for (const m of matches) {
    if (!hasAResult(m.holes)) continue;
    for (const id of [m.playerAId, m.playerBId, ...(members.get(m.teamAId) ?? []), ...(members.get(m.teamBId) ?? [])]) say(m.stageId, id);
  }
  return out;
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
  // A published knockout draw stands (ruling 14): written down before he goes, so that his tie is a
  // walkover and nobody else's moves. And after, where his going settled who is in it.
  const { keepPublishedDraw } = await import("./knockout-result");
  if (opts.launched) await keepPublishedDraw(eventId, { db });
  const played = await hasPlayingHistory(eventId, player.id, db);
  const keep = !!opts.mustKeep || played || (opts.launched && player.status === "confirmed");
  if (keep) {
    await db.player.update({ where: { id: player.id }, data: { status: "withdrawn" } });
    await keepDefaultStakes(eventId, player.id, db);
  } else {
    await db.player.delete({ where: { id: player.id } });
  }
  if (opts.launched) await keepPublishedDraw(eventId, { db });
  return { played, keep };
}
