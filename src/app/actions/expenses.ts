"use server";
import { byAddress } from "@/lib/domain/my-entry";
import { isExpenseCategory } from "@/lib/domain/expense-categories";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { assertEventWritable } from "@/lib/services/club-archive";
import { prisma } from "@/lib/db";
import { revalidatePath } from "next/cache";
import { isIsoDate } from "@/lib/deadline";
import { moneyPeople } from "@/lib/services/playing-history";
import {
  isValidAmount,
  MAX_EXPENSE_CENTS,
  canChangeExpense,
  canUndoSettlement,
} from "@/lib/domain/expenses";
import { money as fmtMoney } from "@/lib/domain/money-format";
import { changedLookAgain, lookAgain, savedAndKept, savedChangedAndKept, type SeenFact } from "@/lib/domain/seen-figure";
import { pressAsSeen, sawOf, sentOf } from "@/lib/services/seen-press";
import { currencyForEvent } from "@/lib/services/organization";
import { inTheMoney, moneyFor } from "@/lib/services/expenses";
import { playerLensFor } from "@/lib/services/money-shown";
import { THE_POT, THE_POT_NAME } from "@/lib/domain/pot-in-hand";
import { lockEventFirst } from "@/lib/services/round-cards";
import { moneyRulesVersion } from "@/lib/domain/money-rules-version";
import { logAudit } from "@/lib/services/action-shared";
import { canAddExpense, resolveExpenseEntry } from "@/lib/domain/expense-entry";
import { golfRegister, golfTermsFor } from "@/lib/domain/golf-terms";
import { PERCENT_WHOLE } from "@/lib/domain/percent-split";
import { oneId } from "@/lib/domain/one-id";
import { waitingRefusal } from "@/lib/domain/settle-waits";

/**
 * Shared-expense actions.
 *
 * Every export here is a public HTTP endpoint that writes about MONEY between
 * friends, which is the highest bar in this app. The rules, stated once:
 *
 *  - Every id is scoped to `session.eventId`. A caller-supplied id is an
 *    attacker-chosen row until something narrows it to this tournament.
 *  - The shares are re-queried against THIS event's field rather than trusted
 *    from the client, the way `setSkinsEntrants` does it. A weight against a
 *    stranger's player id would put a stranger in a settle-up.
 *  - Anyone in the outing may add what they paid for; only the person who
 *    entered a line, or staff, may change or delete it. Somebody else editing
 *    the amount you are owed is the failure this feature cannot have.
 *  - EVERY WRITE IS AUDITED. Money actions in this app did not log, and the
 *    2026-08-12 audit called that out. A number that changed with nobody's
 *    name against it is a number a group cannot resolve an argument about.
 *
 * The app records money. It never moves it — a settlement row says a payment
 * happened, and nothing here has ever touched a payment rail.
 */

export interface ExpenseResult {
  ok: boolean;
  error?: string;
  id?: string;
  /** The split changed over one another screen moved since it was seen: the amount, payer, split and payers held now (D19-UNTOUCHED-BOX). */
  changed?: Record<string, unknown>;
  /** "Saved." and the split this press did not send, kept because another screen changed it (D19-UNTOUCHED-BOX, Q1). */
  said?: string;
}

export interface ExpenseInput {
  description: string;
  amountCents: number;
  paidBy: string;
  /**
   * Who actually put money down, when it was more than one person.
   *
   * Omitted means `paidBy` paid the whole bill. When given, the amounts must
   * total `amountCents` exactly — a credit that does not total the bill puts
   * money into existence and unbalances everybody else's number.
   */
  payers?: Array<{ playerId: string; amountCents: number }>;
  /**
   * Player ids sharing the cost. Omitted means everyone, split evenly.
   *
   * `weight` is the usual case: 1 each is even, 2 is a double share, 0 is on
   * the trip but not on this bill. `amountCents` overrides it for a bill whose
   * amounts do not reduce to a ratio — and if any share sets one, they all
   * must, because the line is then split by exact amounts.
   */
  shares?: Array<{ playerId: string; weight: number; amountCents?: number }>;
  stageId?: string;
  category?: string;
  spentOn?: string;
}

const DESCRIPTION_MAX = 80;
// CATEGORY_MAX went with the free-text category. The value is now checked
// against the offered list instead of being truncated, which is a stronger
// guarantee than a length: a 24-character category nobody offers still could
// not be grouped.

/** Who is signed in, and whether they run this tournament. */
async function requireEventSession() {
  const session = await sessionOnScreen();
  if (!session?.eventId) throw new Error("Not authenticated");
  const isStaff = session.role === "admin" || session.role === "assistant";
  // Every action in this file writes the tournament's money records, which a
  // lapsed club's archive keeps read-only (2026-10-21).
  await assertEventWritable(session.eventId);
  return { session, isStaff, eventId: session.eventId };
}

/**
 * Which player the signed-in person IS, in this tournament.
 *
 * Resolved from the session's email against this event's field — never from a
 * playerId the caller sent, which would be the caller choosing who they are.
 * Returns null for somebody signed in but not entered, which is a real state:
 * an organizer who is not playing.
 */
async function callerEntries(eventId: string, email: string): Promise<string[]> {
  const clean = (email ?? "").trim().toLowerCase();
  if (!clean) return [];
  // Every entry at that address: somebody who withdrew and entered again has two, and the money on either is theirs.
  const mine = await prisma.player.findMany({ where: { eventId, ...byAddress(clean) }, select: { id: true } });
  return mine.map((p) => p.id);
}

/** What somebody who is not in this event is told at every door that writes its costs. */
const enterFirstWords = (organizer: string) => `Only the people playing share this one's costs. Ask the ${organizer} to enter you first.`;

/**
 * CHANGING A COST, TAKING ONE AWAY AND UNDOING A PAYMENT ask what adding one asks: the organizers, and the people the money
 * knows here (`inTheMoney`, which keeps a player who has withdrawn). Having written the line is the second question, not the
 * first. The refusal in words, or null.
 */
async function outsiderRefusal(eventId: string, email: string, isStaff: boolean): Promise<string | null> {
  if (isStaff || (await inTheMoney(eventId, email))) return null;
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { organization: { select: { country: true, golfTerms: true } } },
  });
  return enterFirstWords(golfTermsFor(golfRegister(event?.organization?.country, event?.organization?.golfTerms)).organizer);
}

/**
 * An amount, in the CLUB'S currency.
 *
 * This divided by a hundred and named no currency, which is wrong twice over
 * for a club outside the dollar. The error telling somebody their split is
 * short quoted a figure in the wrong money — and worse, every audit row, which
 * is the record a committee settles an argument from, recorded a bare number
 * that means one amount in London and a hundred times that in Tokyo.
 *
 * Takes the currency rather than reaching for it, so a caller cannot format an
 * amount without having established which money it is in.
 */
const money = (cents: number, currency: string) => fmtMoney(cents, currency);

/**
 * Clean one submission.
 *
 * Returns the row's data plus the shares, or an error. Nothing here trusts a
 * number: `amountCents` is bounded and integral before it reaches any
 * arithmetic, because a NaN in a ledger is every number in it gone.
 */
async function cleanInput(
  eventId: string,
  input: ExpenseInput,
): Promise<
  | { ok: false; error: string }
  | {
      ok: true;
      data: {
        description: string;
        amountCents: number;
        paidBy: string;
        stageId: string;
        category: string;
        spentOn: string;
      };
      shares: Array<{ playerId: string; weight: number; amountCents: number | null }>;
      payers: Array<{ playerId: string; amountCents: number }>;
      /**
       * The club's currency, resolved once here and handed back.
       *
       * Returned rather than re-resolved by the caller so the audit row cannot
       * be written in a different money than the one the amount was just
       * validated against.
       */
      currency: string;
    }
> {
  // Established before any amount reaches a message, so no error can quote a
  // figure without saying which money it is in.
  const currency = await currencyForEvent(eventId);

  const description = (input.description ?? "").trim().slice(0, DESCRIPTION_MAX);
  if (!description) return { ok: false, error: "What was it for?" };

  const amountCents = Math.round(Number(input.amountCents));
  if (!isValidAmount(amountCents)) {
    return {
      ok: false,
      error: `Enter an amount up to ${money(MAX_EXPENSE_CENTS, currency)} — a refund can be negative.`,
    };
  }
  if (amountCents === 0) return { ok: false, error: "An amount of zero isn't an expense." };

  // The payer must be in THIS tournament's field. Without this, an expense
  // could credit somebody who is not on the trip — and every other player's
  // balance would move to pay them.
  const payer = await prisma.player.findFirst({
    where: { id: (input.paidBy ?? "").trim(), eventId },
    select: { id: true },
  });
  if (!payer) return { ok: false, error: "Whoever paid has to be in this tournament." };

  const stageId = (input.stageId ?? "").trim();
  if (stageId) {
    const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { id: true } });
    if (!stage) return { ok: false, error: "That round isn't in this tournament." };
  }

  const spentOn = (input.spentOn ?? "").trim();
  if (spentOn && !isIsoDate(spentOn)) return { ok: false, error: "Pick a date, or leave it blank." };

  // The field this expense may be split across, from the database rather than
  // from the caller. An id the client invented simply is not in this set.
  //
  // TWO sets, because leaving the field separates two questions (2026-10-10).
  // Who MAY be on a bill (`moneyPeople`) is everyone still playing and everyone who has left —
  // withdrawn or disqualified — since a cart hired on Friday is still shared
  // by the player sent home on Saturday. This listed "confirmed, withdrawn"
  // only, so a disqualified player's share was dropped without a word and the
  // others were charged the whole bill, while the money screen went on listing
  // them by name. Who "everyone, evenly" MEANS is narrower: everyone PLAYING,
  // which is the rule `moneyFor` states — it charged whoever had withdrawn.
  const field = await moneyPeople(eventId);
  const inField = new Set(field.map((p) => p.id));
  const playing = field.filter((p) => p.status === "confirmed");

  // OMITTED and EMPTY are not the same request.
  //
  // `undefined` means "no opinion" — the common case, and the default the
  // screen offers: everyone in the field, split evenly. An empty ARRAY is an
  // opinion, and the opinion is "nobody", which must fail rather than quietly
  // becoming its opposite.
  //
  // Written as `input.shares?.length ? ... : everyone` these collapsed, so a
  // caller that sent `shares: []` — a client bug, a stale picker, anyone
  // posting to this endpoint by hand — had the bill split across the WHOLE
  // FIELD instead of being refused. That is the worst available outcome: it
  // charges people who were not on the bill, and it looks deliberate in the
  // ledger afterwards.
  const requested: Array<{ playerId: string; weight: number; amountCents?: number }> =
    input.shares === undefined
      ? playing.map((p) => ({ playerId: p.id, weight: 1 }))
      : input.shares;

  // Any share naming an amount switches the line to exact amounts. Mixing is
  // refused rather than resolved, because "half by weight, half by amount" has
  // no answer a person entering it could predict.
  const byAmount = requested.some((s) => s.amountCents !== undefined && s.amountCents !== null);
  // Rounded without a word, 1.5 and 1 was kept as 2 and 1: $90 came out 60 and 30, and not 54 and 36.
  if (!byAmount && requested.some((s) => Number.isFinite(s.weight) && !Number.isInteger(s.weight))) {
    return { ok: false, error: "Shares have to be whole numbers: for 1.5 and 1, type 3 and 2." };
  }

  /**
   * One row per player, whatever arrived.
   *
   * A repeated playerId passed every check here and then hit
   * `@@unique([expenseId, playerId])` on the way in, throwing out of the
   * action — a 500 to the browser rather than a message, on a screen about
   * money. The domain already collapses duplicates when it splits, so the two
   * agreed about the arithmetic and disagreed about whether the write was
   * even possible.
   *
   * Collapsed by SUMMING, which is what `shareOf` does with them: two rows of
   * weight 1 for one person is a double share, and dropping the second would
   * quietly halve what they owe.
   */
  const merged = new Map<string, { playerId: string; weight: number; amountCents: number | null }>();
  for (const s of requested) {
    if (!inField.has(s.playerId)) continue;
    // Up to a whole split by percent, in hundredths (`PERCENT_WHOLE`): capped at 99, 50.4 / 49.6 was 99 / 99, an even split.
    const weight = Number.isFinite(s.weight) ? Math.max(0, Math.min(PERCENT_WHOLE, Math.round(s.weight))) : 0;
    const exact = byAmount ? Math.round(Number(s.amountCents ?? 0)) : null;
    const seen = merged.get(s.playerId);
    if (!seen) {
      merged.set(s.playerId, { playerId: s.playerId, weight, amountCents: exact });
      continue;
    }
    seen.weight = Math.min(PERCENT_WHOLE, seen.weight + weight);
    if (exact !== null) seen.amountCents = (seen.amountCents ?? 0) + exact;
  }
  const shares = [...merged.values()];

  if (shares.length === 0) return { ok: false, error: "Nobody to split this with." };

  if (byAmount) {
    if (shares.some((s) => !Number.isFinite(s.amountCents as number))) {
      return { ok: false, error: "Give everyone on this bill an amount, or split it by shares instead." };
    }
    /**
     * EACH share within the same bounds as the bill, not just their total.
     *
     * `isValidAmount` was checked on `amountCents` and on nothing else, and
     * the only other test here is that the parts add up to the whole. Two
     * parts can do that and still be absurd: a £10 round of drinks split as
     * `+£20,000,000` on one player and `-£19,999,990` on another sums to £10
     * exactly, passes every check, and fits the column.
     *
     * `addExpense` is a "use server" export, so any signed-in player of the
     * tournament can post that — and the target cannot take it off again,
     * because `canChangeExpense` gives that only to the line's creator or to
     * staff. It stands in their balance, in the standings and in the
     * settle-up's transfer sheet until an organizer removes it.
     */
    if (shares.some((s) => !isValidAmount(s.amountCents ?? 0))) {
      return {
        ok: false,
        error: `Each person's share has to be at most ${money(MAX_EXPENSE_CENTS, currency)}.`,
      };
    }
    const split = shares.reduce((sum, s) => sum + (s.amountCents ?? 0), 0);
    if (split !== amountCents) {
      const diff = amountCents - split;
      return {
        ok: false,
        error: `The amounts come to ${money(split, currency)}, not ${money(amountCents, currency)} — ${
          diff > 0 ? `${money(diff, currency)} short` : `${money(-diff, currency)} over`
        }.`,
      };
    }
  }

  /**
   * Who actually paid.
   *
   * Omitted is the common case and means the named payer covered it. When a
   * list IS given it has to total the bill exactly: `balances` credits payers
   * and debits sharers and is zero-sum only because those credits add up to
   * the amount. Letting $190 of payments stand against a $200 dinner would
   * invent $10 and shift every other player's number.
   */
  // Collapsed the same way as the shares, and for the same reason: a repeated
  // payer id met `@@unique([expenseId, playerId])` and threw. Two lines from
  // one person is one person paying twice, so the amounts add.
  const paid = new Map<string, number>();
  for (const p of input.payers ?? []) {
    if (!inField.has(p.playerId)) continue;
    const cents = Math.round(Number(p.amountCents));
    if (!Number.isFinite(cents)) continue;
    paid.set(p.playerId, (paid.get(p.playerId) ?? 0) + cents);
  }
  const payers = [...paid.entries()]
    .map(([playerId, amountCents]) => ({ playerId, amountCents }))
    .filter((p) => p.amountCents !== 0);

  if (input.payers?.length && payers.length === 0) {
    return { ok: false, error: "Whoever paid has to be in this tournament." };
  }
  if (payers.length > 0) {
    // The same bound, for the same reason: "they add up to the bill" is not
    // enough on its own, because a huge positive and a huge negative add up to
    // anything you like. A payer's credit lands in `balances` exactly as a
    // share's debit does.
    if (payers.some((p) => !isValidAmount(p.amountCents))) {
      return {
        ok: false,
        error: `What each person paid has to be at most ${money(MAX_EXPENSE_CENTS, currency)}.`,
      };
    }
    const laidOut = payers.reduce((sum, p) => sum + p.amountCents, 0);
    if (laidOut !== amountCents) {
      const diff = amountCents - laidOut;
      return {
        ok: false,
        error: `What everyone paid comes to ${money(laidOut, currency)}, not ${money(amountCents, currency)} — ${
          diff > 0 ? `${money(diff, currency)} unaccounted for` : `${money(-diff, currency)} too much`
        }.`,
      };
    }
  }

  return {
    ok: true,
    data: {
      description,
      amountCents,
      paidBy: payer.id,
      stageId,
      /**
       * One of ours, or "other".
       *
       * A `"use server"` export is a public endpoint and will be called with
       * whatever the caller likes — free text here would let anybody write a
       * category the picker never offers and the totals cannot group, which
       * is a ledger that silently stops adding up by category.
       */
      category: isExpenseCategory((input.category ?? "").trim()) ? input.category!.trim() : "other",
      spentOn,
    },
    shares,
    payers,
    currency,
  };
}

export async function addExpense(input: ExpenseInput): Promise<ExpenseResult> {
  const { session, isStaff, eventId } = await requireEventSession();
  /**
   * WHO MAY WRITE ONE DOWN, checked HERE and not only on the form.
   *
   * A `"use server"` export is a public HTTP endpoint — this file's own header
   * says so — and a form that hides its button stops nobody. The tournament's
   * setting is read fresh on every call rather than passed in, for the same
   * reason the shares are re-queried rather than trusted.
   *
   * The refusal NAMES who can, which is this codebase's idiom for a closed
   * door: `resolveThirdPlace` and the draw button both explain rather than
   * disappear. "Not allowed" would leave a player who fronted the minibus with
   * nowhere to go and no idea who to hand the receipt to.
   */
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { expenseEntry: true, organization: { select: { country: true, golfTerms: true } } },
  });
  const entry = resolveExpenseEntry({ eventEntry: event?.expenseEntry });
  const inField = isStaff || (await inTheMoney(eventId, session.email));
  if (!canAddExpense({ entry, isStaff, inField })) {
    const terms = golfTermsFor(golfRegister(event?.organization?.country, event?.organization?.golfTerms));
    if (!inField) return { ok: false, error: enterFirstWords(terms.organizer) };
    return {
      ok: false,
      error: `The ${terms.organizers} add the shared costs for this one — send them what you paid for.`,
    };
  }

  const clean = await cleanInput(eventId, input);
  if (!clean.ok) return { ok: false, error: clean.error };

  const expense = await prisma.expense.create({
    data: {
      eventId,
      ...clean.data,
      /**
       * The EMAIL, not the display name.
       *
       * This is an identity — `canChangeExpense` decides who may edit a line
       * by comparing against it — and a display name is not one. A player who
       * self-registers picks their own name, so setting it to somebody else's
       * granted edit rights over that person's expenses. An email is unique
       * per account and nobody chooses another's.
       *
       * The screen shows a name rather than this: the service maps it back
       * through the field. Rows written before this hold a name and still
       * match on the name branch, which is the weaker check they were always
       * relying on.
       */
      createdBy: session.email || session.name,
      shares: { create: clean.shares },
      payments: { create: clean.payers },
    },
  });

  await logAudit(
    eventId,
    "expense.add",
    `${clean.data.description} ${money(clean.data.amountCents, clean.currency)} paid by ${clean.data.paidBy}, split ${clean.shares.length} ways`,
  );
  revalidatePath("/", "layout");
  return { ok: true, id: expense.id };
}

/**
 * Change a line.
 *
 * Staff, or whoever entered it. Not "anyone in the outing": the amount you
 * are owed being edited by somebody else, silently, is the one thing that
 * would make a group stop trusting the ledger.
 */
/** A split as the club compares it: each person, their weight and any exact amount, in one order; none is null. */
const splitOf = (v: unknown) => {
  if (!Array.isArray(v) || v.length === 0) return null;
  return v
    .map((s: { playerId?: unknown; weight?: unknown; amountCents?: unknown }) => ({
      p: String(s?.playerId ?? ""),
      w: Number(s?.weight ?? 1),
      a: s?.amountCents === null || s?.amountCents === undefined ? null : Number(s.amountCents),
    }))
    .sort((x, y) => (x.p < y.p ? -1 : x.p > y.p ? 1 : 0));
};
const payersOf = (v: unknown) => {
  if (!Array.isArray(v) || v.length === 0) return null;
  return v.map((s: { playerId?: unknown; amountCents?: unknown }) => ({ p: String(s?.playerId ?? ""), a: Number(s?.amountCents ?? 0) })).sort((x, y) => (x.p < y.p ? -1 : x.p > y.p ? 1 : 0));
};
/**
 * THE FACTS OF A LINE (D19-UNTOUCHED-BOX; the Golf Product Lead's ruling of 22 Dec 2026, "Forms still to cover"). The amount, who
 * paid and the split are ONE fact (rule 5): each decides what everybody owes, so changed over a figure another screen moved since
 * it was seen, the whole press is refused in words (rule 2). The description, the category, the round and the day are plain.
 */
const EXPENSE_FACTS: readonly SeenFact[] = [
  {
    name: "split",
    parts: ["amountCents", "paidBy", "shares", "payers"],
    decides: true,
    clean: (p, v) => (p === "amountCents" ? Number(v) : p === "paidBy" ? String(v ?? "").trim() : p === "shares" ? splitOf(v) : payersOf(v)),
  },
  ...["description", "category", "stageId", "spentOn"].map((n): SeenFact => ({ name: n, parts: [n], decides: false, clean: (_p, v) => String(v ?? "").trim() })),
];
const SPLIT_PARTS = ["amountCents", "paidBy", "shares", "payers"];
const EXPENSE_MOVED = "EXPENSE_MOVED";
type ExpenseHeld = {
  amountCents: number;
  paidBy: string;
  description: string;
  category: string;
  stageId: string | null;
  spentOn: string;
  shares: { playerId: string; weight: number; amountCents: number | null }[];
  payments: { playerId: string; amountCents: number }[];
};
const EXPENSE_HELD = {
  amountCents: true, paidBy: true, description: true, category: true, stageId: true, spentOn: true,
  shares: { select: { playerId: true, weight: true, amountCents: true } },
  payments: { select: { playerId: true, amountCents: true } },
} as const;
const expenseFacts = (x: ExpenseHeld) => ({
  amountCents: x.amountCents, paidBy: x.paidBy, shares: x.shares, payers: x.payments, description: x.description, category: x.category,
  stageId: x.stageId ?? "", spentOn: x.spentOn,
});
/** What moved of the line's split since it was seen: the amount, else who paid (each with its figure now), else the split itself. */
async function splitMoved(eventId: string, x: ExpenseHeld, saw: Record<string, unknown> | undefined): Promise<{ subject: string; now: string | null }> {
  const split = EXPENSE_FACTS[0];
  const moved = (p: string) => !!saw && p in saw && JSON.stringify(split.clean!(p, saw[p])) !== JSON.stringify(split.clean!(p, expenseFacts(x)[p as "amountCents"]));
  if (moved("amountCents") || !saw) return { subject: "The amount", now: money(x.amountCents, await currencyForEvent(eventId)) };
  if (moved("paidBy")) {
    const payer = await prisma.player.findFirst({ where: { id: x.paidBy, eventId }, select: { name: true } });
    return { subject: "Who paid", now: payer?.name ?? "somebody else" };
  }
  return { subject: "The split", now: null };
}
/** The line refused for its split, naming what moved. */
async function expenseRefusal(eventId: string, x: ExpenseHeld, saw: Record<string, unknown> | undefined): Promise<string> {
  const { subject, now } = await splitMoved(eventId, x, saw);
  return now === null ? changedLookAgain(subject) : lookAgain(subject, now);
}
/**
 * Saved, keeping a split this press did not send that another screen changed since it was seen (Q1): "Saved. The amount was changed
 * to $80 on another screen and is kept." Null when nothing was kept, or the press said nothing of what it saw.
 */
async function expenseKept(eventId: string, x: ExpenseHeld, saw: Record<string, unknown> | undefined, kept: readonly string[]): Promise<string | null> {
  if (!saw || !kept.includes("split")) return null;
  const { subject, now } = await splitMoved(eventId, x, saw);
  return now === null ? savedChangedAndKept(subject) : savedAndKept(subject, now);
}

export async function updateExpense(expenseId: string, input: Partial<ExpenseInput> & { saw?: Record<string, unknown> }): Promise<ExpenseResult> {
  expenseId = oneId(expenseId) ?? "";
  const { session, isStaff, eventId } = await requireEventSession();

  const existing = await prisma.expense.findFirst({
    where: { id: expenseId, eventId },
    select: { id: true, createdBy: true, ...EXPENSE_HELD },
  });
  if (!existing) return { ok: false, error: "That expense isn't in this tournament." };
  const changing = await outsiderRefusal(eventId, session.email, isStaff);
  if (changing) return { ok: false, error: changing };

  // The shared rule, so the screen's Edit button and this check cannot
  // disagree — an offered button the server then refuses reads as a broken
  // app rather than as a rule.
  if (!canChangeExpense(existing.createdBy, { name: session.name, email: session.email, isStaff })) {
    return { ok: false, error: "Only whoever entered this, or an organizer, can change it." };
  }

  /**
   * ONLY WHAT WAS SENT IS WRITTEN (D19-UNTOUCHED-BOX, rule 1): a press of the description alone leaves the amount, the payer and
   * the split as the club holds them, whoever set them. The split changed over a figure the person never saw is refused, whole.
   */
  const judged = pressAsSeen(EXPENSE_FACTS, expenseFacts(existing), input);
  if (!judged.ok) {
    // Refused: the screens are drawn again with what the club holds (design section 3), the pressing one keeps its typing.
    revalidatePath("/", "layout");
    return { ok: false, error: await expenseRefusal(eventId, existing, sawOf(input)), changed: judged.changed };
  }
  const writes = new Set(judged.write);
  const splitWritten = SPLIT_PARTS.some((p) => writes.has(p));
  // The line judged complete: what was not sent, as held. Payers not sent stay only while the amount and the payer do.
  const sent = sentOf(EXPENSE_FACTS, input) as Partial<ExpenseInput>;
  const keepsPayers = sent.payers === undefined && !writes.has("amountCents") && !writes.has("paidBy") && existing.payments.length > 0;
  const whole: ExpenseInput = {
    description: existing.description,
    amountCents: existing.amountCents,
    paidBy: existing.paidBy,
    shares: existing.shares.map((s) => ({ playerId: s.playerId, weight: s.weight, ...(s.amountCents === null ? {} : { amountCents: s.amountCents }) })),
    category: existing.category,
    ...(keepsPayers ? { payers: existing.payments } : {}),
    ...sent,
    ...(input.stageId === undefined ? {} : { stageId: input.stageId }),
    ...(input.spentOn === undefined ? {} : { spentOn: input.spentOn }),
  };
  const clean = await cleanInput(eventId, whole);
  if (!clean.ok) return { ok: false, error: clean.error };
  // The round and the day stay as they are when the caller says nothing of them (H6 10).
  const { stageId, spentOn } = clean.data;
  const scalar = {
    ...(writes.has("description") ? { description: clean.data.description } : {}),
    ...(writes.has("category") ? { category: clean.data.category } : {}),
    ...(splitWritten ? { amountCents: clean.data.amountCents, paidBy: clean.data.paidBy } : {}),
    // The round and the day only when sent and not as held (rule 4): the same round sent again writes nothing.
    ...(writes.has("stageId") ? { stageId } : {}),
    ...(writes.has("spentOn") ? { spentOn } : {}),
  };
  // Sent exactly as the club holds it (a resend after a lost answer): Saved, nothing written, so nothing on the record (rule 4).
  if (Object.keys(scalar).length === 0) {
    revalidatePath("/", "layout");
    const said = await expenseKept(eventId, existing, sawOf(input), judged.kept);
    return { ok: true, id: existing.id, ...(said ? { said } : {}) };
  }
  const heldSplit = JSON.stringify([splitOf(existing.shares), payersOf(existing.payments)]);

  if (Object.keys(scalar).length > 0) {
    try {
      await prisma.$transaction(async (tx) => {
        // The line's row first, and only as it was read: a split another phone saved in between leaves nothing to write here.
        const wrote = await tx.expense.updateMany({
          where: { id: existing.id, eventId, ...(splitWritten ? { amountCents: existing.amountCents, paidBy: existing.paidBy } : {}) },
          data: scalar,
        });
        if (wrote.count === 0) throw new Error(EXPENSE_MOVED);
        if (!splitWritten) return;
        // Holding the row, the split is read again: changed since the first read, nothing of this press is written.
        const shares = await tx.expenseShare.findMany({ where: { expenseId: existing.id, expense: { eventId } }, select: { playerId: true, weight: true, amountCents: true } });
        const payments = await tx.expensePayment.findMany({ where: { expenseId: existing.id, expense: { eventId } }, select: { playerId: true, amountCents: true } });
        if (JSON.stringify([splitOf(shares), payersOf(payments)]) !== heldSplit) throw new Error(EXPENSE_MOVED);
        // Shares are replaced wholesale rather than merged: a diff would have to
        // decide what an absent id means, and "removed from the split" and "not
        // sent this time" are not the same thing. Payments go the same way, and
        // leaving them behind would collide with the (expenseId, playerId) unique key.
        await tx.expenseShare.deleteMany({ where: { expenseId: existing.id, expense: { eventId } } });
        await tx.expensePayment.deleteMany({ where: { expenseId: existing.id, expense: { eventId } } });
        if (clean.shares.length > 0) await tx.expenseShare.createMany({ data: clean.shares.map((s) => ({ ...s, expenseId: existing.id })) });
        if (clean.payers.length > 0) await tx.expensePayment.createMany({ data: clean.payers.map((p) => ({ ...p, expenseId: existing.id })) });
      });
    } catch (e) {
      if (!(e instanceof Error) || e.message !== EXPENSE_MOVED) throw e;
      revalidatePath("/", "layout");
      const now = await prisma.expense.findFirst({ where: { id: existing.id, eventId }, select: EXPENSE_HELD });
      if (!now) return { ok: false, error: "That expense isn't in this tournament." };
      const held = expenseFacts(now);
      return {
        ok: false,
        error: await expenseRefusal(eventId, now, sawOf(input) ?? { amountCents: existing.amountCents, paidBy: existing.paidBy }),
        changed: { amountCents: held.amountCents, paidBy: held.paidBy, shares: held.shares, payers: held.payers },
      };
    }
  }

  await logAudit(
    eventId,
    "expense.update",
    `${existing.description} ${money(existing.amountCents, clean.currency)} → ${clean.data.description} ${money(clean.data.amountCents, clean.currency)}`,
  );
  revalidatePath("/", "layout");
  const said = await expenseKept(eventId, existing, sawOf(input), judged.kept);
  return { ok: true, id: existing.id, ...(said ? { said } : {}) };
}

export async function removeExpense(expenseId: string): Promise<ExpenseResult> {
  expenseId = oneId(expenseId) ?? "";
  const { session, isStaff, eventId } = await requireEventSession();

  const existing = await prisma.expense.findFirst({
    where: { id: expenseId, eventId },
    select: { id: true, createdBy: true, description: true, amountCents: true },
  });
  if (!existing) return { ok: false, error: "That expense isn't in this tournament." };
  const removing = await outsiderRefusal(eventId, session.email, isStaff);
  if (removing) return { ok: false, error: removing };

  if (!canChangeExpense(existing.createdBy, { name: session.name, email: session.email, isStaff })) {
    return { ok: false, error: "Only whoever entered this, or an organizer, can remove it." };
  }

  // Shares cascade with the expense.
  const currency = await currencyForEvent(eventId);
  await prisma.expense.delete({ where: { id: expenseId } });
  await logAudit(
    eventId,
    "expense.remove",
    `Removed ${existing.description} ${money(existing.amountCents, currency)}`,
  );
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Record that somebody actually settled up.
 *
 * A FACT, not a status. The app is not moving this money and the copy must
 * never imply otherwise — this row says "Dave handed Ann $40", and the ledger
 * from here on is the standing position minus what has already changed hands.
 *
 * Both sides must be in the field, the amount must be positive (a settlement
 * is a payment; a negative one would be the same payment the other way and is
 * recorded as such), and it is audited like every other money write.
 */
/**
 * How recently an identical handover counts as the same double-tap rather than
 * a second payment. Generous enough to swallow a slow retry, far short of any
 * plausible genuine repeat of the exact same amount between the same two people.
 */
const SETTLEMENT_DEDUP_MS = 15_000;

export async function recordSettlement(
  fromPlayerId: string,
  toPlayerId: string,
  cents: number,
): Promise<ExpenseResult> {
  fromPlayerId = oneId(fromPlayerId) ?? "";
  toPlayerId = oneId(toPlayerId) ?? "";
  const { session, isStaff, eventId } = await requireEventSession();

  const amount = Math.round(Number(cents));
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_EXPENSE_CENTS) {
    return { ok: false, error: "Enter what actually changed hands." };
  }
  if (fromPlayerId === toPlayerId) return { ok: false, error: "That's the same player." };

  const both = await prisma.player.findMany({
    where: { eventId, id: { in: [fromPlayerId, toPlayerId] } },
    select: { id: true, name: true },
  });
  // The pot the organizer holds is the one party that is not a player: it pays its winners (`pot-in-hand.ts`).
  if (fromPlayerId === THE_POT || toPlayerId === THE_POT) both.push({ id: THE_POT, name: THE_POT_NAME });
  if (both.length !== 2) return { ok: false, error: "Both players have to be in this tournament." };

  /**
   * AND THE CALLER HAS TO BE ONE OF THEM.
   *
   * This checked only that both parties were in the tournament, so any
   * signed-in player could record "Ann handed Bob £200" between two other
   * people — a payment that never happened, moving both their balances, with
   * somebody else's name on it. Being in the field is not standing to say
   * what changed hands between two other members of it.
   *
   * Staff keep the exception, because a treasurer who collected the cash IS
   * the person who knows, and often is not one of the two.
   */
  if (!isStaff) {
    const me = await callerEntries(eventId, session.email);
    if (!me.includes(fromPlayerId) && !me.includes(toPlayerId)) {
      return {
        ok: false,
        error: "Only the two people involved, or an organizer, can record a settle-up.",
      };
    }
  }

  /**
   * IDEMPOTENT AGAINST A DOUBLE-TAP. "Mark settled" is easy to press twice on a
   * phone, and a second identical handover recorded seconds after the first is
   * that same press arriving again, not a second payment — recording it twice
   * would understate what is still owed between these two. Two genuine, separate
   * payments of the EXACT same amount between the same two people within seconds
   * do not happen; a double-submit does. A short window catches the real case
   * with no schema change; a truly simultaneous pair is the rarer race a unique
   * constraint would need, noted in docs/audit-round-4-findings.md (#9).
   */
  const recent = await prisma.settlement.findFirst({
    where: {
      eventId,
      fromPlayerId,
      toPlayerId,
      cents: amount,
      settledAt: { gte: new Date(Date.now() - SETTLEMENT_DEDUP_MS) },
    },
    select: { id: true },
  });
  if (recent) return { ok: true };

  const nameOf = (id: string) => both.find((p) => p.id === id)?.name ?? id;
  const currency = await currencyForEvent(eventId);

  /**
   * WHAT THIS PAYMENT IS PAYING, captured now rather than inferred later.
   *
   * The standing position is worked out live from the expenses, the skins and
   * the side games. So a settlement that exactly cleared a debt stops looking
   * like one the moment any of those move — an expense corrected next week, a
   * skins result adjusted, a money rule fixed — and the bare row cannot then
   * tell "they paid what they owed" from "they underpaid by six pounds".
   *
   * Read rather than trusted from the caller: the amount comes off a form, and
   * a client that sent its own idea of the debt could write a settlement that
   * claims to have cleared one that never existed.
   */
  const samePayment = { eventId, fromPlayerId, toPlayerId, cents: amount };
  const recorded = await prisma.settlement.count({ where: samePayment });
  const view = await moneyFor(eventId, session.email, { isStaff });
  const standing = view.transfers.find(
    (t) => t.fromPlayerId === fromPlayerId && t.toPlayerId === toPlayerId,
  );

  /**
   * AN AMOUNT THAT WAITS IS NOT RECORDED (M12; `domain/settle-waits.ts`). The screen gives a waiting line no press, but a
   * second phone, or a page opened before the game went back to "not final", still has one. Refused here, from the same
   * list the screen is drawn from, so the wrong second payment is never on the record. What is asked today is taken.
   */
  const waits = standing?.waitsCents ?? 0;
  if (standing && waits > 0 && amount > standing.cents - waits) {
    revalidatePath("/", "layout");
    const askedNow = standing.cents - waits;
    return {
      ok: false,
      error: waitingRefusal(nameOf(fromPlayerId), nameOf(toPlayerId), money(waits, currency), askedNow > 0 ? money(askedNow, currency) : ""),
    };
  }

  /**
   * A PAYMENT IS RECORDED ONCE (H6 2, 12 Dec 2026). He pressed Mark settled, and a minute later the other of the two, or
   * the treasurer, pressed it on a page opened before: two payments, and the winner told to give one back. So the same
   * payment is taken again only where the ledger says that much is owed again.
   *
   * While the standings are held from players, a player's same payment is recorded once, whatever the ledger says: a second
   * is the organizer's to record.
   */
  const stands = (id: string) => view.standing.find((s) => s.playerId === id)?.netCents ?? 0;
  const held = recorded > 0 && !isStaff && !!(await playerLensFor({ email: session.email, role: "player", viewRole: "player" }, eventId))?.held;
  if (recorded > 0 && (held || Math.min(-stands(fromPlayerId), stands(toPlayerId)) < amount)) {
    revalidatePath("/", "layout");
    return { ok: false, error: `${money(amount, currency)} from ${nameOf(fromPlayerId)} to ${nameOf(toPlayerId)} is already recorded.` };
  }

  const written = await prisma.$transaction(async (tx) => {
    // Two presses together wait for one another here, and the second finds the first's row.
    await lockEventFirst(tx, eventId);
    if ((await tx.settlement.count({ where: samePayment })) !== recorded) return false;
    await tx.settlement.create({
      data: {
        ...samePayment,
        recordedBy: session.name || session.email,
        // Absent when the ledger shows nothing outstanding between these two —
        // a real case (somebody settling ahead of an expense being entered), and
        // one where a zero would claim the debt was nil rather than unknown.
        owedCents: standing ? standing.cents : null,
        rulesVersion: moneyRulesVersion(),
      },
    });
    return true;
  });
  if (!written) return { ok: true };

  await logAudit(
    eventId,
    "expense.settle",
    `${nameOf(fromPlayerId)} → ${nameOf(toPlayerId)} ${money(amount, currency)}`,
  );
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Undo a settlement recorded by mistake. Staff, or whoever recorded it. */
export async function removeSettlement(settlementId: string): Promise<ExpenseResult> {
  settlementId = oneId(settlementId) ?? "";
  const { session, isStaff, eventId } = await requireEventSession();

  const existing = await prisma.settlement.findFirst({
    where: { id: settlementId, eventId },
    select: { id: true, recordedBy: true, cents: true, fromPlayerId: true, toPlayerId: true },
  });
  if (!existing) return { ok: false, error: "That settlement isn't in this tournament." };
  const undoing = await outsiderRefusal(eventId, session.email, isStaff);
  if (undoing) return { ok: false, error: undoing };

  /**
   * Staff, whoever recorded it, or EITHER PARTY TO IT.
   *
   * The two people are the ones who know whether the money changed hands, and
   * leaving them out was the sharper half of the bug above: a settlement
   * recorded between two other people could not be undone by either of them.
   * A wrong entry nobody named in it can remove is worse than one anybody can
   * make.
   */
  // One rule, from the domain — the same function the row that offers the
  // Undo button reads, so the screen can never show a button the server
  // refuses. It shipped enforced here and askable nowhere, which is why
  // nothing offered it at all.
  const me = isStaff ? [] : await callerEntries(eventId, session.email);
  const allowed = [undefined, ...me].some((playerId) =>
    canUndoSettlement(existing, { name: session.name, email: session.email, isStaff, playerId }),
  );
  if (!allowed) {
    return {
      ok: false,
      error: "Only the two people involved, whoever recorded it, or an organizer, can undo it.",
    };
  }

  const currency = await currencyForEvent(eventId);
  await prisma.settlement.delete({ where: { id: settlementId } });
  await logAudit(
    eventId,
    "expense.settle.undo",
    `Removed settlement ${money(existing.cents, currency)} (${existing.fromPlayerId} → ${existing.toPlayerId})`,
  );
  revalidatePath("/", "layout");
  return { ok: true };
}
