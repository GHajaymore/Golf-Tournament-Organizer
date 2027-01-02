"use server";
import { myPlayerIds } from "@/lib/services/me";
import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { archiveRefusalFor, assertEventWritable } from "@/lib/services/club-archive";
import { isContestKind, CONTEST_LABEL } from "@/lib/domain/contests";
import { SPONSOR_NAME_MAX, sponsorUrl } from "@/lib/domain/contest-board";
import { MAX_EXPENSE_CENTS } from "@/lib/domain/expenses";
import { logAudit } from "@/lib/services/action-shared";
import { refuseIfLocked } from "@/lib/services/tournament-status";
import { contestsToConfirmAgain } from "@/lib/services/confirm-again";
import { CONTEST_WINNERS } from "@/lib/domain/confirm-again";
import { namesTouched, samePeople, shownLists, shownWinners, type PotPress, type WinnersPress } from "@/lib/domain/who-is-in";
import { outOfThePotSince, winnersNamedSince, wonSinceStaysIn } from "@/lib/domain/seen-figure";
import { enteredCardCount, EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "@/lib/services/round-cards";
import { inFieldOrder, outOfThePot, wonUnseen } from "@/lib/services/contest-winners";
import { money } from "@/lib/domain/money-format";
import { oneId } from "@/lib/domain/one-id";
import { stakeFromTheFieldRefusal } from "@/lib/services/game-people";
import { contestStatesFor } from "@/lib/services/expenses";
import { GAME_HAS_STARTED } from "@/lib/domain/pot-entry";
import { currencyForEvent } from "@/lib/services/organization";
import { KNOCKOUT_STAGE_TYPES } from "@/lib/stage-types";

/**
 * Side bets: closest to the pin, long drive, and whatever the first tee
 * invented.
 *
 * Organizer-run, like the skins pot and for the same reason: this is money
 * between players, and who won the long drive is a committee fact rather than
 * a self-report. Every export here is a public HTTP endpoint, so each one
 * proves the caller is staff and that every id belongs to their tournament.
 *
 * Every write is audited. These actions record money; they never move it.
 */

export interface ContestResult {
  ok: boolean;
  error?: string;
  id?: string;
  /** Refused because the page never showed who has won it: who the club holds now, for the page to show. */
  changed?: { winnerIds: string[] };
}

const NAME_MAX = 60;

async function requireStaff(): Promise<{ eventId: string; name: string }> {
  const session = await sessionOnScreen();
  if (!session?.eventId) throw new Error("Not signed in");
  // `role`, not `viewRole` — see the note on `requireStaff` in card-photo.ts.
  if (session.role !== "admin" && session.role !== "assistant") {
    throw new Error("Only an organizer or assistant can do that");
  }
  await assertEventWritable(session.eventId);
  return { eventId: session.eventId, name: session.name || session.email };
}


/** The contest, proved to be in the caller's tournament. */
async function contestInEvent(eventId: string, contestId: string) {
  const contest = await prisma.contest.findFirst({
    where: { id: oneId(contestId) ?? "", eventId },
    include: { entrants: true },
  });
  if (!contest) throw new Error("That contest isn't in this tournament");
  return contest;
}

/** The subset of the given ids that are really in this event's field. */
async function fieldIds(eventId: string, playerIds: string[], db: Pick<Prisma.TransactionClient, "player"> = prisma): Promise<string[]> {
  const rows = await db.player.findMany({
    where: { eventId, id: { in: [...new Set(playerIds.filter(Boolean))] } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export async function addContest(input: {
  kind: string;
  name: string;
  buyInCents: number;
  stageId?: string;
  hole?: number;
}): Promise<ContestResult> {
  const { eventId, name: by } = await requireStaff();
  // A contest's definition is what was OFFERED: shut at completion, Reopen the way out (PR L). Who is in it, who has paid and who won are not.
  const locked = await refuseIfLocked(eventId, "money", "add a contest");
  if (locked) return locked;

  const kind = isContestKind(input.kind) ? input.kind : "other";
  const name = (input.name ?? "").trim().slice(0, NAME_MAX) || CONTEST_LABEL[kind];

  const buyInCents = Math.round(Number(input.buyInCents));
  // A stake is never negative: a contest you get PAID to enter is not a
  // contest, and it would put money into the ledger from nowhere.
  if (!Number.isFinite(buyInCents) || buyInCents < 0 || buyInCents > MAX_EXPENSE_CENTS) {
    return { ok: false, error: "Enter a stake per player, or zero for a free contest." };
  }

  const stageId = (input.stageId ?? "").trim();
  if (stageId) {
    const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { id: true } });
    if (!stage) return { ok: false, error: "That round isn't in this tournament." };
  }

  const hole = Math.round(Number(input.hole ?? 0));
  const contest = await prisma.contest.create({
    data: {
      eventId,
      stageId,
      kind,
      name,
      hole: Number.isFinite(hole) && hole > 0 && hole <= 18 ? hole : 0,
      buyInCents,
      createdBy: by,
    },
  });

  await logAudit(eventId, "contest.add", `${name} at ${money(buyInCents, await currencyForEvent(eventId))} a player`);
  revalidatePath("/", "layout");
  return { ok: true, id: contest.id };
}

/**
 * Who is in.
 *
 * Only the names this press ticked or unticked are changed (`namesTouched`):
 * `press` says who the page showed as in. Without it, the whole list is taken
 * against who is in now. A name ticked in is re-queried against the field, so an
 * id the client invented cannot enter a stranger into a pot. A winner taken out
 * goes with their row — a contest cannot be won by somebody who is not in it once
 * the organizer has taken them out — and nobody else's win is written here.
 *
 * BUT NOT A WINNER THE PAGE NEVER SHOWED (PT-9): taken out by a page drawn before
 * they were named, the win would go and nobody would be told. Refused in words, and
 * they stay in. Who is in, and who has won, are read behind the Event lock.
 */
export async function setContestEntrants(contestId: string, playerIds: string[], press?: PotPress): Promise<ContestResult> {
  const { eventId } = await requireStaff();
  const contest = await contestInEvent(eventId, contestId);
  // Everything below is of the contest that was read in this tournament, by its own id.
  contestId = contest.id;

  /**
   * Writes the names this press touched, and leaves everybody else where they are.
   *
   * This used to delete every row for the contest and recreate the ids it was
   * given, which destroyed two kinds of row that were not its business:
   *
   *   - a player the organizer had explicitly taken OUT. Their row is the only
   *     record of that decision, and in an opt-out pot a player with no row is
   *     in and settled — so deleting it put them straight back in the pot and
   *     charged them the buy-in, from an unrelated tick on somebody else.
   *   - a player's outstanding ask. `ContestEntry.confirmed` defaults to TRUE,
   *     so an unconfirmed self-signup either vanished from the collect list
   *     with nothing to show it was made, or came back as a paid stake the
   *     organizer never collected.
   *
   * Both sibling actions were fixed for exactly this and say so at length —
   * `setSideGameEntrants` and `setSkinsEntrants`. Contests, which is where the
   * confirmed-defaults-true rule is actually documented, is the one reader
   * that never got it.
   *
   * An id ticked in IS confirmed: an organizer ticking somebody in is the
   * confirmation.
   *
   * `skipDuplicates` because another desk may have made the row since: the same
   * person ticked in twice is in once. The record says who is in when this has
   * been written, not how many names were sent.
   */
  const done = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx: Prisma.TransactionClient): Promise<{ ok: true; inPot: number } | ContestRefusal> => {
          await lockEventFirst(tx, eventId);
          const rows = await tx.contestEntry.findMany({ where: { contestId, confirmed: true, excluded: false }, select: { playerId: true } });
          const { added, takenOut } = namesTouched(playerIds, shownLists(press) ?? [rows.map((e) => e.playerId)]);
          const staysIn = await wonUnseen(tx, eventId, contestId, rows.map((e) => e.playerId).filter((id) => takenOut.includes(id)), press);
          if (staysIn) return { ok: false, error: wonSinceStaysIn(staysIn.name), changed: { winnerIds: staysIn.winnerIds } };
          const ids = await fieldIds(eventId, added, tx);
          // A stake is taken only from a player in the field (`stakeFromTheFieldRefusal`): asked of the names this press brings
          // in, never of somebody whose stake is in already. Refused whole, so nothing of the press is written.
          const inAlready = new Set(rows.map((e) => e.playerId));
          const broughtIn = ids.filter((id) => !inAlready.has(id));
          const gone = await stakeFromTheFieldRefusal(eventId, broughtIn, tx);
          if (gone) return { ok: false, error: gone };
          await tx.contestEntry.deleteMany({
            where: { contestId, playerId: { in: takenOut }, confirmed: true, excluded: false },
          });
          await tx.contestEntry.updateMany({
            where: { contestId, playerId: { in: ids } },
            data: { confirmed: true, excluded: false },
          });
          await tx.contestEntry.createMany({
            data: ids.map((playerId) => ({ contestId, playerId, confirmed: true })),
            skipDuplicates: true,
          });
          return { ok: true, inPot: await tx.contestEntry.count({ where: { contestId, confirmed: true, excluded: false } }) };
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  if (!done.ok) {
    revalidatePath("/", "layout"); // the page is drawn again, with who has won it
    return done;
  }

  await logAudit(eventId, "contest.entrants", `${contest.name}: ${done.inPot} in`);
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Who won it.
 *
 * More than one is a tie, and the pot splits between them to the cent. An
 * empty list puts the contest back to undecided, which pays and charges
 * nobody — the state a pot sits in while it is still being played for.
 *
 * TWO DESKS, ONE WINNER (the Golf Product Lead, 24 Dec 2026, third sheet, 1b). `press` says who
 * the page showed. Lettice named on a page drawn before Ambrose was: written over him, she
 * is paid his pot; put beside him, it is a tie nobody measured. So it is REFUSED IN WORDS,
 * never merged, with no row and no line on the record. In this order, behind the Event lock:
 *
 *   1. a press that says nothing of what it showed is written as sent, its line included;
 *   2. the club holds exactly what was sent: Saved, no row changes, and the line is written
 *      only where the page had DRAWN that same list. "Nobody won it" from a page that shows
 *      nobody answers the committee's question; a winner pressed off who had been taken off
 *      already does not (seventh sheet, 3);
 *   3. the club holds a list this page did not show, and this person never sent: refused, naming who holds it;
 *   4. a name this press ADDS that its page drew in the pot, and that is out of the pot now, is refused by name (ninth sheet, 1);
 *   5. anything else is written.
 */
export async function setContestWinners(contestId: string, winnerIds: string[], press?: WinnersPress): Promise<ContestResult> {
  const { eventId } = await requireStaff();
  // Everything below is of the contest that was read in this tournament, by its own id.
  contestId = (await contestInEvent(eventId, contestId)).id;

  const winners = new Set(await fieldIds(eventId, winnerIds));
  const shown = shownWinners(press);
  const shownIn = shownLists(press);
  const saved = await refusedIfBusy(
    () => prisma.$transaction(async (tx: Prisma.TransactionClient) => nameTheWinners(tx, eventId, contestId, winners, shown, shownIn), { maxWait: 5_000, timeout: 15_000 }),
    EVENT_BUSY_REFUSAL,
  );
  if (saved.ok && saved.line !== null) await logAudit(eventId, CONTEST_WINNERS, saved.line, { matchId: contestId });
  revalidatePath("/", "layout"); // refused too: the page is drawn again, with who the club holds
  return saved.ok ? { ok: true } : saved;
}

type ContestRefusal = { ok: false; error: string; changed?: { winnerIds: string[] } };

/** The press judged and written, all of it behind the Event lock. `line`: what the record says of it, or null where it says nothing. */
async function nameTheWinners(
  tx: Prisma.TransactionClient,
  eventId: string,
  contestId: string,
  winners: ReadonlySet<string>,
  shown: readonly (readonly string[])[] | null,
  shownIn: readonly (readonly string[])[] | null,
): Promise<{ ok: true; line: string | null } | ContestRefusal> {
  await lockEventFirst(tx, eventId);
  const contest = await tx.contest.findFirst({
    where: { id: contestId, eventId },
    select: { name: true, entryMode: true, entrants: { select: { playerId: true, won: true, confirmed: true, excluded: true } } },
  });
  if (!contest) return { ok: false, error: "That contest isn't in this tournament." };
  const held = contest.entrants.filter((e) => e.won).map((e) => e.playerId);
  const heldAlready = shown !== null && samePeople(held, [...winners]);
  if (shown !== null && heldAlready && !samePeople(shown[shown.length - 1], [...winners])) return { ok: true, line: null };
  if (shown !== null && !heldAlready && !shown.some((ids) => samePeople(ids, held))) {
    const named = await inFieldOrder(tx, eventId, held);
    return { ok: false, error: winnersNamedSince(named.map((p) => p.name)), changed: { winnerIds: named.map((p) => p.id) } };
  }
  const added = [...winners].filter((id) => !held.includes(id));
  const cameOut = await outOfThePot(tx, eventId, contest, added, shownIn);
  if (cameOut) return { ok: false, error: outOfThePotSince(cameOut), changed: { winnerIds: held } };
  // Read before anything is written: an empty answer to a contest that waits is "nobody won it", and to any other "reopened".
  const waited = (await contestsToConfirmAgain(eventId, tx)).has(contestId);

  /**
   * A winner who never staked is legal — see domain/contests — where the page
   * drew them as out of the pot, or the press says nothing of who was in; but
   * they need an entry row to be recorded on, so one is created for them.
   *
   * What `confirmed` should be depends entirely on the MODE, because the two
   * modes read a missing row in opposite ways.
   *
   * Opt-in: no row means not in the pot, so a row created purely to record a
   * win must not charge anybody. `confirmed: false` says so explicitly, and
   * omitting it took the column default of TRUE and charged the buy-in — the
   * exact opposite of the sentence above.
   *
   * Opt-out: no row means IN and settled — that is what "everyone in the
   * field" means, and it is the ordinary state of an opt-out contest, where
   * there are usually no rows at all. So `confirmed: false` here does not
   * record "did not stake"; it removes a paid-up player from their own pot.
   * Recording the winner shrank the pot by one stake, flipped `youConfirmed`
   * false, and put that player on the organizer's "Asked to join — take their
   * money" list for money already handed over. Reopening does not undo it:
   * clearing winners only sets `won: false`, so the row and its false
   * `confirmed` persist.
   *
   * Creating the row must therefore leave membership exactly as the mode
   * already had it, which for opt-out means confirmed.
   */
  const staked = contest.entryMode === "opt-out";
  if (!heldAlready) {
    await tx.contestEntry.updateMany({ where: { contestId }, data: { won: false } });
    for (const playerId of winners) {
      await tx.contestEntry.upsert({
        where: { contestId_playerId: { contestId, playerId } },
        update: { won: true },
        create: { contestId, playerId, won: true, confirmed: staked },
      });
    }
  }

  /**
   * This line answers a "confirm again" (G3), so it carries the contest it is about (`matchId`, the line's subject). An
   * empty answer to one is the committee saying nobody won it; and a disqualified player named all the same is allowed,
   * and on the record as confirmed after his disqualification.
   */
  const ruledOut = winners.size
    ? await tx.player.findMany({ where: { eventId, id: { in: [...winners] }, status: "disqualified" }, select: { name: true } })
    : [];
  const after = ruledOut.length ? `. Confirmed after the disqualification: ${ruledOut.map((p) => p.name).join(", ")}` : "";
  return { ok: true, line: winners.size ? `${contest.name}: ${winners.size} winner(s)${after}` : `${contest.name}: ${waited ? "nobody won it" : "reopened"}` };
}

/**
 * A player putting their own name down, from the app.
 *
 * This is an INTENTION, not a stake. The money is cash on the first tee, so
 * the row is written unconfirmed and contributes nothing to anybody's balance
 * until the organizer says they have it — counting it earlier would tell three
 * other people they are owed money that does not exist, which is the failure
 * an expense ledger cannot survive.
 *
 * A player may only ever put down (or withdraw) THEMSELVES, matched on the
 * registration email the way every score guard does it. And they cannot
 * withdraw once the organizer has taken the cash: that is a conversation, not
 * a button.
 */
export async function requestContestEntry(contestId: string, join: boolean): Promise<ContestResult> {
  contestId = oneId(contestId) ?? "";
  const session = await getSession();
  if (!session?.eventId) throw new Error("Not signed in");
  const archived = await archiveRefusalFor(session.eventId, "player");
  if (archived) return { ok: false, error: archived };

  const contest = await prisma.contest.findFirst({
    where: { id: contestId, eventId: session.eventId },
    select: { id: true, name: true, entryMode: true, stageId: true, entrants: { where: { won: true }, select: { playerId: true } } },
  });
  if (!contest) return { ok: false, error: "That game isn't in this tournament." };

  // In the field is `myPlayerIds`, the one answer: a confirmed entry at the caller's own address.
  const mine = [...(await myPlayerIds(session.eventId, session.email))];
  const me = mine.length
    ? await prisma.player.findFirst({ where: { id: { in: mine }, eventId: session.eventId }, orderBy: { id: "asc" }, select: { id: true, name: true } })
    : null;
  if (!me) return { ok: false, error: "You aren't in this tournament's field." };

  const existing = await prisma.contestEntry.findUnique({
    where: { contestId_playerId: { contestId, playerId: me.id } },
  });

  /**
   * An opt-out pot starts with everybody in, so both taps mean the opposite
   * thing and neither of them is a row saying "asked to join".
   *
   * Writing one anyway is what this used to do, and `potMembership` reads an
   * unconfirmed row as "the organizer has not been paid" — which in opt-out
   * mode moves the player from `entrants` to `pending`. So tapping a button
   * labelled "I'm in" was the single act that took a player OUT of the pot,
   * shrank it by their buy-in, and disqualified them from winning it.
   *
   * Here "out" is an EXCLUSION, which is the column that exists for a decision
   * about playing, and "in" is the removal of one. `confirmed` stays a
   * decision about money and is left to the organizer.
   */
  if (contest.entryMode === "opt-out") {
    // Its round's first score, anybody's (a tie decided, on a knockout round, and not the only player of a flight recorded without a match ("<her>|"); the tournament's, for a contest across all of it), or a contest no longer open.
    const started =
      session.role === "player" &&
      ((await enteredCardCount(session.eventId, contest.stageId)) > 0 ||
        (await prisma.bracketWinner.count({ where: { eventId: session.eventId, winnerId: { not: "" }, NOT: { players: { endsWith: "|" } }, event: { stages: { some: { id: contest.stageId, type: { in: [...KNOCKOUT_STAGE_TYPES] } } } } } })) > 0 ||
        (await contestStatesFor(session.eventId))({ ...contest, winnerIds: contest.entrants.map((e) => e.playerId) }) !== "open");
    if (join) {
      // Already in — the only thing that can be keeping them out is an
      // exclusion, so clear it. Nothing else to write.
      if (existing?.excluded) {
        if (started) return { ok: false, error: GAME_HAS_STARTED };
        await prisma.contestEntry.delete({ where: { id: existing.id } });
        await logAudit(session.eventId, "contest.request", `${me.name} opted back into ${contest.name}`);
      }
      revalidatePath("/", "layout");
      return { ok: true };
    }
    if (existing?.confirmed && !existing.excluded) {
      return { ok: false, error: "The organizer has your money for this one — ask them to take you out." };
    }
    if (started && !existing?.excluded) return { ok: false, error: GAME_HAS_STARTED };
    await prisma.contestEntry.upsert({
      where: { contestId_playerId: { contestId, playerId: me.id } },
      update: { excluded: true, confirmed: false },
      create: { contestId, playerId: me.id, excluded: true, confirmed: false },
    });
    await logAudit(session.eventId, "contest.request", `${me.name} opted out of ${contest.name}`);
    revalidatePath("/", "layout");
    return { ok: true };
  }

  if (!join) {
    if (existing?.confirmed) {
      return { ok: false, error: "The organizer has your money for this one — ask them to take you out." };
    }
    if (existing) await prisma.contestEntry.delete({ where: { id: existing.id } });
    revalidatePath("/", "layout");
    return { ok: true };
  }

  if (existing) return { ok: true };
  // upsert, not create: two quick taps both pass the existence check above, and
  // a second create then throws P2002 as a 500. The unique (contestId, playerId)
  // makes the second an idempotent no-op instead.
  await prisma.contestEntry.upsert({
    where: { contestId_playerId: { contestId, playerId: me.id } },
    update: {},
    create: { contestId, playerId: me.id, confirmed: false },
  });
  await logAudit(session.eventId, "contest.request", `${me.name} asked to join ${contest.name}`);
  revalidatePath("/", "layout");
  return { ok: true };
}

/** The organizer says the cash is in. This is what puts a stake in the pot. */
export async function confirmContestEntry(
  contestId: string,
  playerId: string,
  paid: boolean,
): Promise<ContestResult> {
  contestId = oneId(contestId) ?? "";
  playerId = oneId(playerId) ?? "";
  // Read as yes or no, once: what is asked below and what is written are the same answer.
  paid = paid === true;
  const { eventId } = await requireStaff();
  const contest = await contestInEvent(eventId, contestId);

  const entry = await prisma.contestEntry.findUnique({
    where: { contestId_playerId: { contestId, playerId } },
  });
  if (!entry) return { ok: false, error: "They haven't put their name down." };
  // A stake is taken only from a player in the field; one handed back is always taken (`stakeFromTheFieldRefusal`).
  if (paid === true) {
    const gone = await stakeFromTheFieldRefusal(eventId, playerId);
    if (gone) return { ok: false, error: gone };
  }

  await prisma.contestEntry.update({ where: { id: entry.id }, data: { confirmed: paid } });
  await logAudit(
    eventId,
    "contest.confirm",
    `${contest.name}: ${paid ? "took" : "un-took"} a stake`,
  );
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Who sponsors a contest, and their website (2026-10-17).
 *
 * A record and a thank-you on the public board, never money. Empty name clears
 * it. A website that is not https is refused in words rather than dropped, so
 * nobody finds the link missing on the day.
 */
export async function setContestSponsor(contestId: string, sponsorName: string, website: string): Promise<ContestResult> {
  const { eventId } = await requireStaff();
  const contest = await contestInEvent(eventId, contestId);
  const name = (sponsorName ?? "").trim().slice(0, SPONSOR_NAME_MAX);
  const url = name ? sponsorUrl(website ?? "") : "";
  if (url === null) return { ok: false, error: "The website must be an https address, like https://example.com." };
  await prisma.contest.update({ where: { id: contest.id }, data: { sponsorName: name, sponsorUrl: url } });
  await logAudit(eventId, "contest.sponsor", name ? `${contest.name}: sponsored by ${name}` : `${contest.name}: no sponsor`);
  revalidatePath("/", "layout");
  return { ok: true, id: contest.id };
}

export async function removeContest(contestId: string): Promise<ContestResult> {
  const { eventId } = await requireStaff();
  const locked = await refuseIfLocked(eventId, "money", "remove a contest");
  if (locked) return locked;
  const contest = await contestInEvent(eventId, contestId);

  // Entries cascade with the contest.
  await prisma.contest.delete({ where: { id: contest.id } });
  await logAudit(eventId, "contest.remove", `Removed ${contest.name}`);
  revalidatePath("/", "layout");
  return { ok: true };
}
