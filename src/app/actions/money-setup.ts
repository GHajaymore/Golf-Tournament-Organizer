"use server";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { assertEventWritable } from "@/lib/services/club-archive";
import { organizationAccess } from "@/lib/services/org-access";
import { prisma } from "@/lib/db";
import { formattingForEvent } from "@/lib/services/organization";
import { minorUnitsFrom, money } from "@/lib/domain/money-format";
import { revalidatePath } from "next/cache";
import { isMoneyMode } from "@/lib/domain/money-mode";
import { isPotEntryMode, NAMED_GAME_IS_ITS_PLAYERS } from "@/lib/domain/pot-entry";
import { groupOfGame } from "@/lib/domain/pot-audience";
import { isExpenseEntry, resolveExpenseEntry } from "@/lib/domain/expense-entry";
import { isValidAmount, MAX_EXPENSE_CENTS } from "@/lib/domain/expenses";
import { isIsoDate } from "@/lib/deadline";
import { logAudit } from "@/lib/services/action-shared";
import { refuseIfLocked } from "@/lib/services/tournament-status";
import type { Prisma } from "@prisma/client";
import type { PotPress } from "@/lib/domain/who-is-in";
import { wonSinceStaysIn } from "@/lib/domain/seen-figure";
import { oneId } from "@/lib/domain/one-id";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "@/lib/services/round-cards";
import { wonUnseen } from "@/lib/services/contest-winners";

/**
 * Choosing how a tournament handles money, and running the kitty.
 *
 * Same rules as the expense actions next door, for the same reason — these
 * write about money:
 *
 *  - every id is narrowed to `session.eventId` in the same where clause it is
 *    used in, so a caller-supplied id can only ever match a row in this
 *    tournament;
 *  - organizers only, because the mode decides what an entire screen shows and
 *    the kitty is the club's own book rather than a shared ledger;
 *  - every write is audited. A money figure that changed with nobody's name
 *    against it is one a committee cannot settle an argument about.
 */

export interface MoneyResult {
  ok: boolean;
  error?: string;
  /** `setPotExcluded` on a contest: refused because the page never showed they had won it. Who the club holds now. */
  changed?: { winnerIds: string[] };
}

async function requireOrganizer(): Promise<{ eventId: string; name: string } | null> {
  const session = await sessionOnScreen();
  if (!session?.eventId) return null;
  if (session.role !== "admin" && session.role !== "assistant") return null;
  // A lapsed club's archive is read-only, money records included (2026-10-21).
  await assertEventWritable(session.eventId);
  return { eventId: session.eventId, name: session.name };
}

function refresh() {
  revalidatePath("/", "layout");
}

/** Log a money change, the way the expense actions do. */

/**
 * What THIS tournament does with money.
 *
 * An empty string is a real value here and means "follow the club" — which is
 * how a tournament goes back to the default after being set, rather than being
 * stuck with whatever was chosen once.
 */
export async function setEventMoneyMode(mode: string): Promise<MoneyResult> {
  const who = await requireOrganizer();
  if (!who) return { ok: false, error: "An organizer sets how money is handled." };
  // The money mode is what was OFFERED: shut at completion, Reopen the way out (PR L).
  const eventId = who.eventId;
  const locked = await refuseIfLocked(eventId, "money", "change how money is handled");
  if (locked) return locked;
  const clean = (mode ?? "").trim();
  if (clean !== "" && !isMoneyMode(clean)) return { ok: false, error: "Unknown money setting." };

  await prisma.event.update({ where: { id: who.eventId }, data: { moneyMode: clean } });
  await logAudit(who.eventId, "money.mode", `${who.name} set this tournament to ${clean || "follow the club"}`, { actor: who.name });
  refresh();
  return { ok: true };
}

/**
 * Who may WRITE a shared cost down — see `domain/expense-entry.ts`.
 *
 * A qualifier on `split`, not a fourth money mode, and stored per tournament
 * rather than per club because the same society's roll-up and its away day
 * want opposite answers.
 *
 * An empty string is a real value here for the same reason it is on the mode:
 * it is the way back to the default, which is "anyone playing".
 */
export async function setExpenseEntry(entry: string): Promise<MoneyResult> {
  const who = await requireOrganizer();
  if (!who) return { ok: false, error: "An organizer decides who can add a cost." };
  const clean = (entry ?? "").trim();
  if (clean !== "" && !isExpenseEntry(clean)) return { ok: false, error: "Unknown entry setting." };

  await prisma.event.update({ where: { id: who.eventId }, data: { expenseEntry: clean } });
  await logAudit(
    who.eventId,
    "money.expense-entry",
    `${who.name} set shared costs to be added by ${resolveExpenseEntry({ eventEntry: clean }) === "staff" ? "organizers only" : "anyone playing"}`,
    { actor: who.name },
  );
  refresh();
  return { ok: true };
}

/** The club's default, for every tournament that has not chosen its own. */
export async function setOrgMoneyMode(mode: string): Promise<MoneyResult> {
  /**
   * NO TOURNAMENT REQUIRED — this is the club's default, and "Decide how money
   * works" is step three of a new club's checklist, before any tournament
   * exists. `requireOrganizer` demanded one, so a new club was told "An
   * organizer sets how money is handled" at the step it had been sent to
   * (walked 2026-09-28). The authority is the club check below, which is the
   * one that matters and works with or without a tournament open.
   */
  const session = await sessionOnScreen();
  if (!session) return { ok: false, error: "Not signed in." };
  const who = { eventId: session.eventId, name: session.name || session.email };
  const clean = (mode ?? "").trim();
  if (clean !== "" && !isMoneyMode(clean)) return { ok: false, error: "Unknown money setting." };

  /**
   * A CLUB-WIDE default needs club-wide authority, not an event role.
   *
   * This was reached through the event, "the same way the roster is" — and a
   * roster is genuinely the club's list that an event's staff maintain. A
   * money mode is not: it is a house default that EVERY OTHER TOURNAMENT
   * inherits, including ones this person has no access to. So a guest brought
   * in to run one Saturday medal — an assistant, at that, which the check
   * above admits — could hide the expense ledger and settle-up across the
   * whole club.
   *
   * `organizationAccess` is the rule every other club-level setter uses, and
   * `org-access.ts` explains at length why "organizer of an event" was the
   * wrong reading. This was the one setter that did not ask it.
   */
  const access = await organizationAccess(session);
  if (!access) return { ok: false, error: "No organization found." };
  if (!access.canEdit) {
    return {
      ok: false,
      error: "Only a Commissioner or Admin can change the club's money default.",
    };
  }

  await prisma.organization.update({ where: { id: access.organizationId }, data: { moneyMode: clean } });
  // The audit trail is per tournament; a club with none yet has nowhere to
  // write the line, and nothing has been played under the old default.
  if (who.eventId) {
    await logAudit(who.eventId, "money.mode.club", `${who.name} set the club default to ${clean || "follow the kind"}`, { actor: who.name });
  }
  refresh();
  return { ok: true };
}

/**
 * Whether a pot is opt-in or opt-out.
 *
 * Two ids, one action, because the two pot types differ only in which table
 * they live in and an organizer thinks of them as one thing.
 */
export async function setPotEntryMode(
  potType: "contest" | "sideGame",
  potId: string,
  mode: string,
): Promise<MoneyResult> {
  potId = oneId(potId) ?? "";
  const who = await requireOrganizer();
  if (!who) return { ok: false, error: "An organizer sets who is in a pot." };
  // How a pot is entered is part of its definition: shut at completion (PR L). Who is in it (`setPotExcluded`) is the ledger's.
  const eventId = who.eventId;
  const locked = await refuseIfLocked(eventId, "money", "change how a pot is entered");
  if (locked) return locked;
  if (!isPotEntryMode(mode)) return { ok: false, error: "Unknown entry setting." };
  // "Everyone" is everybody a game is between (`groupOfGame`): a game under a name that gives it no people has only those ticked into it.
  const named = potType === "sideGame" && mode === "opt-out" ? await prisma.sideGame.findFirst({ where: { id: potId, eventId, groupKey: { not: "" } }, select: { stageId: true, groupKey: true, agreedWith: true } }) : null;
  const sheet = named && (await prisma.stage.findUnique({ where: { id: named.stageId }, select: { teeSheet: true } }))?.teeSheet;
  if (named && !groupOfGame(named, sheet ?? "")) return { ok: false, error: NAMED_GAME_IS_ITS_PLAYERS };

  if (potType === "contest") {
    const r = await prisma.contest.updateMany({
      where: { id: potId, eventId: who.eventId },
      data: { entryMode: mode },
    });
    if (r.count === 0) return { ok: false, error: "That contest isn't in this tournament." };
  } else {
    const r = await prisma.sideGame.updateMany({
      where: { id: potId, eventId: who.eventId, ...(named && { groupKey: named.groupKey }) },
      data: { entryMode: mode },
    });
    if (r.count === 0) return { ok: false, error: "That side game isn't in this tournament." };
  }

  await logAudit(who.eventId, "pot.entry-mode", `${who.name} set a pot to ${mode}`, { actor: who.name });
  refresh();
  return { ok: true };
}

/**
 * Take somebody out of an opt-out pot, or put them back.
 *
 * The row is created when they are excluded and deleted when they are put
 * back, so an opt-out pot with nobody excluded carries no rows at all —
 * which is what makes "everyone is in" true without forty rows saying so.
 *
 * TAKEN OUT OF A CONTEST, A WIN GOES WITH THEM, as it does where players opt in
 * (`setContestEntrants`): left the winner, they were paid a pot they have no stake
 * in. Nobody else's win moves. A win the page never showed (`press`) is not taken:
 * refused in words, and they stay in (the Golf Product Lead, 24 Dec 2026, PT-9).
 *
 * PUT BACK IN, A WIN IS NEITHER GIVEN NOR TAKEN (the same day, ninth sheet, 1).
 * Taken out by this door they had none left. Out and still the winner, as an older
 * version left them, the row is kept with its win and says that they are in.
 * Both ways are behind the Event lock, so no name pressed lands in between.
 */
export async function setPotExcluded(
  potType: "contest" | "sideGame",
  potId: string,
  playerId: string,
  excluded: boolean,
  press?: PotPress,
): Promise<MoneyResult> {
  potId = oneId(potId) ?? "";
  playerId = oneId(playerId) ?? "";
  const who = await requireOrganizer();
  if (!who) return { ok: false, error: "An organizer sets who is in a pot." };

  // The player must be in THIS tournament's field, and the pot in this
  // tournament — neither id is trusted from the browser.
  const player = await prisma.player.findFirst({
    where: { id: playerId, eventId: who.eventId },
    select: { id: true, name: true },
  });
  if (!player) return { ok: false, error: "That player isn't in this tournament." };

  if (potType === "contest") {
    const pot = await prisma.contest.findFirst({
      where: { id: potId, eventId: who.eventId },
      select: { id: true },
    });
    if (!pot) return { ok: false, error: "That contest isn't in this tournament." };
    const refused = await refusedIfBusy(
      () =>
        prisma.$transaction(
          async (tx: Prisma.TransactionClient): Promise<{ ok: false; error: string; changed?: { winnerIds: string[] } } | null> => {
            await lockEventFirst(tx, who.eventId);
            if (excluded) {
              const won = await wonUnseen(tx, who.eventId, pot.id, [playerId], press);
              if (won) return { ok: false, error: wonSinceStaysIn(won.name), changed: { winnerIds: won.winnerIds } };
              await tx.contestEntry.upsert({
                where: { contestId_playerId: { contestId: pot.id, playerId } },
                create: { contestId: pot.id, playerId, excluded: true, confirmed: false },
                update: { excluded: true, won: false },
              });
              return null;
            }
            const itsRow = { contestId: pot.id, playerId, excluded: true };
            await tx.contestEntry.updateMany({ where: { ...itsRow, won: true }, data: { excluded: false, confirmed: true } });
            await tx.contestEntry.deleteMany({ where: itsRow });
            return null;
          },
          { maxWait: 5_000, timeout: 15_000 },
        ),
      EVENT_BUSY_REFUSAL,
    );
    if (refused) {
      refresh(); // the page is drawn again, with who has won it
      return refused;
    }
  } else {
    const pot = await prisma.sideGame.findFirst({
      where: { id: potId, eventId: who.eventId },
      select: { id: true },
    });
    if (!pot) return { ok: false, error: "That side game isn't in this tournament." };
    if (excluded) {
      await prisma.sideGameEntry.upsert({
        where: { sideGameId_playerId: { sideGameId: pot.id, playerId } },
        create: { sideGameId: pot.id, playerId, excluded: true, confirmed: false },
        update: { excluded: true },
      });
    } else {
      await prisma.sideGameEntry.deleteMany({ where: { sideGameId: pot.id, playerId, excluded: true } });
    }
  }

  await logAudit(
    who.eventId,
    "pot.excluded",
    `${who.name} ${excluded ? "took" : "put"} ${player.name} ${excluded ? "out of" : "back in"} a pot`,
    { actor: who.name },
  );
  refresh();
  return { ok: true };
}

export interface FundInput {
  direction: string;
  description: string;
  amount: string;
  category?: string;
  occurredOn?: string;
  stageId?: string;
}

/** Add a line to the tournament's kitty — a fee collected, or a cost paid. */
export async function addFundLine(input: FundInput): Promise<MoneyResult> {
  const who = await requireOrganizer();
  if (!who) return { ok: false, error: "An organizer keeps the kitty." };

  const direction = input.direction === "in" ? "in" : input.direction === "out" ? "out" : "";
  if (!direction) return { ok: false, error: "Say whether that is money in or money out." };

  const description = (input.description ?? "").trim().slice(0, 200);
  if (!description) return { ok: false, error: "What was it for?" };

  // The same reading and the same ceiling as an expense, so the two money
  // features cannot disagree about what a valid amount is — AND the same
  // reader, in the club's own currency.
  //
  // This multiplied by a hundred, which is only right where a hundred minor
  // units make one. A Tokyo club entering a ¥5,000 entry fee stored ¥500,000
  // and the kitty was out by a hundredfold from the first line. `money()` was
  // taught about currency and this was not; a parser and a formatter that
  // disagree is the same one-rule-two-readers fault, in the half that writes.
  const { currency, locale } = await formattingForEvent(who.eventId);
  const amountCents = minorUnitsFrom((input.amount ?? "").toString(), currency, locale);
  if (!isValidAmount(amountCents)) {
    return { ok: false, error: `Enter an amount up to ${money(MAX_EXPENSE_CENTS, currency)}.` };
  }
  if (amountCents <= 0) return { ok: false, error: "An amount of zero isn’t a line." };

  const occurredOn = (input.occurredOn ?? "").trim();
  if (occurredOn && !isIsoDate(occurredOn)) return { ok: false, error: "That date doesn't look right." };

  // A round id is optional and, when given, must be one of this tournament's.
  const stageId = (input.stageId ?? "").trim();
  if (stageId) {
    const stage = await prisma.stage.findFirst({
      where: { id: stageId, eventId: who.eventId },
      select: { id: true },
    });
    if (!stage) return { ok: false, error: "That round isn't in this tournament." };
  }

  await prisma.tournamentFund.create({
    data: {
      eventId: who.eventId,
      stageId,
      direction,
      description,
      amountCents,
      category: (input.category ?? "").trim().slice(0, 40),
      occurredOn,
      createdBy: who.name,
    },
  });
  await logAudit(
    who.eventId,
    "fund.add",
    `${who.name} recorded ${direction === "in" ? "money in" : "money out"}: ${description}`,
    { actor: who.name },
  );
  refresh();
  return { ok: true };
}

export async function removeFundLine(lineId: string): Promise<MoneyResult> {
  lineId = oneId(lineId) ?? "";
  const who = await requireOrganizer();
  if (!who) return { ok: false, error: "An organizer keeps the kitty." };

  const r = await prisma.tournamentFund.deleteMany({ where: { id: lineId, eventId: who.eventId } });
  if (r.count === 0) return { ok: false, error: "That line isn't in this tournament." };

  await logAudit(who.eventId, "fund.remove", `${who.name} removed a kitty line`, { actor: who.name });
  refresh();
  return { ok: true };
}
