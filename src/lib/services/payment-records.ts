import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { byAddress } from "@/lib/domain/my-entry";
import { clubToday } from "@/lib/domain/club-clock";
import { money } from "@/lib/domain/money-format";
import { moneyRulesVersion } from "@/lib/domain/money-rules-version";
import {
  PAYMENT_ACTS,
  cleanPaymentChange,
  cleanPaymentRecord,
  detailsSnapshot,
  isRefused,
  nextStatus,
  settleCapRefusal,
  settles,
  sideOf,
  writesSettlement,
  type PaymentAct,
  type PaymentDetails,
  type PaymentMethod,
  type PaymentParties,
  type PaymentStatus,
  type PartyKind,
  type RecordedAs,
} from "@/lib/domain/payment-record";
import { archiveRefusalFor } from "./club-archive";
import { moneyFor } from "./expenses";
import { currencyForEvent } from "./organization";
import { lockEventFirst } from "./round-cards";
import { logAudit } from "./action-shared";

/**
 * THE ONE WRITER OF RECORDED PAYMENTS (R1 of the record-only money design, 8 Dec 2026).
 *
 * Every status change of a `PaymentRecord`, and every `Settlement` row a record makes, is written here and
 * nowhere else (`one-writer-of-payments.test.ts`). The rules are `domain/payment-record.ts`; this file asks them
 * and writes the result:
 *
 *   - WHO the person is comes from the caller's SESSION (address, organizer or not) and is resolved against this
 *     tournament's field here, inside the lock: a caller cannot hand in a player id to be somebody else.
 *   - Every act runs inside one transaction holding `lockEventFirst`, and the record is re-read inside it
 *     (`where: { id, eventId }`), so two presses of Got it at once settle once, and an id from another
 *     tournament matches nothing.
 *   - Only a SETTLED player-to-player record writes the `Settlement` row the figures read; leaving `settled`
 *     deletes it; a correction moves its amount. Entering `settled` or correcting upwards may not settle more
 *     than is owed (`settleCapRefusal`), by figures read before the lock and checked unchanged inside it.
 *   - Every change writes one `PaymentRecordChange` row in the same transaction.
 *   - The demo club refuses every act (a visitor on it is a stranger), failing CLOSED: the event is read first and
 *     a fault throws rather than writes.
 *   - Nothing here runs on a clock. There is no act a job, a cron, a webhook or an account feed performs, and
 *     `nothing-confirms-a-payment-by-itself.test.ts` keeps every such caller away from this file.
 *
 * TourneyHQ records money; it never moves it (Hard rule 7). Nothing here calls a payment provider.
 *
 * No server action calls this yet: the actions (`recordSettlement` reshaped, `paymentGotIt`,
 * `paymentNotReceived`, `changePayment`, `resolvePayment`, `removeSettlement`) arrive with the screen in the
 * stacked follow-up, each asking the session and then this.
 */

/** The person acting, from their session. Never from a payload. */
export interface PaymentActor {
  email: string;
  name: string;
  isStaff: boolean;
}

export type PaymentActRequest =
  | { act: "record"; payload: unknown }
  | { act: "edit" | "correct"; recordId: string; payload: unknown }
  | { act: "got-it" | "not-received" | "withdraw" | "resolve-paid" | "resolve-not-paid" | "undo"; recordId: string };

export type PaymentActResult = { ok: true; recordId: string; status: PaymentStatus } | { ok: false; error: string };

/** P5R's words (`pe-demo-all-features-8dec.md`, section 3), until its domain file lands and this asks it. */
export const PAYMENT_DEMO_REFUSAL = "This is a demo club, so nothing was saved.";
export const PAYMENT_LIST_CHANGED = "The list changed. Look again.";
const NOT_HERE = "That payment isn't in this tournament.";
const ID_MAX = 64;

/** The acts that can add to what has changed hands, and so are capped by what is owed. */
const MAY_ADD: ReadonlySet<PaymentAct> = new Set<PaymentAct>(["record", "got-it", "resolve-paid", "correct"]);

type Tx = Prisma.TransactionClient;

interface Figures {
  /** `Settlement` rows as read before the figures: ids and amounts, sorted. */
  fingerprint: string;
  currency: string;
  /** Each player's standing, after what is settled; below zero owes. */
  standing: Map<string, number>;
  /** What the settle-up says this one hands that one, keyed `from>to`. */
  owed: Map<string, number>;
}

function fingerprintOf(rows: Array<{ id: string; cents: number }>): string {
  return rows
    .map((r) => `${r.id}:${r.cents}`)
    .sort()
    .join(",");
}

/** Read OUTSIDE the lock (the figures are heavy and read on the shared client); checked unchanged inside it. */
async function figuresFor(eventId: string): Promise<Figures> {
  // The settlements first: one landing between this read and the figures makes the in-lock re-read differ,
  // which refuses. Read after, it could slip in unseen.
  const before = await prisma.settlement.findMany({ where: { eventId }, select: { id: true, cents: true } });
  const [view, currency] = await Promise.all([moneyFor(eventId, ""), currencyForEvent(eventId)]);
  return {
    fingerprint: fingerprintOf(before),
    currency,
    standing: new Map(view.standing.map((s) => [s.playerId, s.netCents])),
    owed: new Map(view.transfers.map((t) => [`${t.fromPlayerId}>${t.toPlayerId}`, t.cents])),
  };
}

class Refusal extends Error {}

/**
 * The cap, asked inside the lock: the settlements must be the ones the figures were read with, and the amount
 * added must fit what the payer owes and the receiver is owed.
 */
async function assertFits(tx: Tx, eventId: string, figures: Figures, parties: PaymentParties, addCents: number): Promise<void> {
  const now = await tx.settlement.findMany({ where: { eventId }, select: { id: true, cents: true } });
  if (fingerprintOf(now) !== figures.fingerprint) throw new Refusal(PAYMENT_LIST_CHANGED);
  const refusal = settleCapRefusal({
    addCents,
    payerOwesCents: Math.max(0, -(figures.standing.get(parties.fromPlayerId) ?? 0)),
    receiverIsOwedCents: Math.max(0, figures.standing.get(parties.toPlayerId) ?? 0),
    currency: figures.currency,
  });
  if (refusal) throw new Refusal(refusal);
}

interface Stored extends PaymentParties, PaymentDetails {
  id: string;
  status: PaymentStatus;
  settlementId: string;
  currency: string;
}

const STORED_SELECT = {
  id: true,
  fromKind: true,
  fromPlayerId: true,
  toKind: true,
  toPlayerId: true,
  cents: true,
  method: true,
  paidOn: true,
  note: true,
  status: true,
  settlementId: true,
  currency: true,
} as const;

function asStored(r: {
  id: string;
  fromKind: string;
  fromPlayerId: string;
  toKind: string;
  toPlayerId: string;
  cents: number;
  method: string;
  paidOn: string;
  note: string;
  status: string;
  settlementId: string;
  currency: string;
}): Stored {
  // The CHECK `PaymentRecord_parties` holds every stored row to the domain's lists.
  return {
    ...r,
    fromKind: r.fromKind as PartyKind,
    toKind: r.toKind as PartyKind,
    method: r.method as PaymentMethod,
    status: r.status as PaymentStatus,
  };
}

function validRequest(request: PaymentActRequest): string | null {
  if (typeof request !== "object" || request === null) return "That could not be read.";
  if (!(PAYMENT_ACTS as readonly string[]).includes(request.act)) return "That could not be read.";
  if (request.act === "record") return null;
  const id = (request as { recordId?: unknown }).recordId;
  if (typeof id !== "string" || !id || id.length > ID_MAX) return NOT_HERE;
  return null;
}

/**
 * Do one act to one record, as one person, or say why not.
 *
 * `eventId` and `actor` come from the caller's session; `request` is the payload and is cleaned here.
 */
export async function applyPaymentAct(
  eventId: string,
  actor: PaymentActor,
  request: PaymentActRequest,
): Promise<PaymentActResult> {
  const email = (actor?.email ?? "").trim().toLowerCase();
  if (!eventId || !email) return { ok: false, error: "Sign in again." };
  const bad = validRequest(request);
  if (bad) return { ok: false, error: bad };

  // FAIL CLOSED on the demo: a fault here throws, and nothing is written.
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { organization: { select: { isDemo: true, timeZone: true } } },
  });
  if (!event) return { ok: false, error: "That tournament isn't here." };
  if (event.organization.isDemo) return { ok: false, error: PAYMENT_DEMO_REFUSAL };

  const archived = await archiveRefusalFor(eventId, actor.isStaff ? "organizer" : "player");
  if (archived) return { ok: false, error: archived };

  // The club's day, asked of the club (docs/claude/club-clock.md): a payment cannot be dated after it.
  const today = clubToday(event.organization.timeZone);
  let fresh: ReturnType<typeof cleanPaymentRecord> | null = null;
  let change: ReturnType<typeof cleanPaymentChange> | null = null;
  if (request.act === "record") {
    fresh = cleanPaymentRecord(request.payload, { clubToday: today });
    if (!fresh.ok) return { ok: false, error: fresh.error };
  } else if (request.act === "edit" || request.act === "correct") {
    change = cleanPaymentChange(request.payload, { clubToday: today });
    if (!change.ok) return { ok: false, error: change.error };
  }

  const figures = MAY_ADD.has(request.act) ? await figuresFor(eventId) : null;
  const byName = (actor.name ?? "").trim().slice(0, 120);

  let outcome: { recordId: string; status: PaymentStatus; parties: PaymentParties; cents: number; currency: string };
  try {
    outcome = await prisma.$transaction(async (tx) => {
      await lockEventFirst(tx, eventId);
      const me = await tx.player.findFirst({ where: { eventId, ...byAddress(email) }, select: { id: true } });
      const viewer = { playerId: me?.id ?? null, isStaff: actor.isStaff === true };

      if (request.act === "record") {
        const clean = fresh && fresh.ok ? fresh.value : null;
        if (!clean) throw new Refusal("That payment could not be read.");
        return recordOne(tx, { eventId, email, byName, viewer, clean, figures });
      }
      const recordId = request.recordId;
      const row = await tx.paymentRecord.findFirst({ where: { id: recordId, eventId }, select: STORED_SELECT });
      if (!row) throw new Refusal(NOT_HERE);
      const patch = change && change.ok ? change.value : {};
      return moveOne(tx, { eventId, email, byName, viewer, act: request.act, stored: asStored(row), patch, figures });
    });
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, error: e.message };
    throw e;
  }

  const names = await prisma.player.findMany({
    where: { eventId, id: { in: [outcome.parties.fromPlayerId, outcome.parties.toPlayerId].filter(Boolean) } },
    select: { id: true, name: true },
  });
  const nameOf = (id: string) => names.find((p) => p.id === id)?.name ?? "the club";
  await logAudit(
    eventId,
    `payment.${request.act}`,
    `${nameOf(outcome.parties.fromPlayerId)} → ${nameOf(outcome.parties.toPlayerId)} ${money(outcome.cents, outcome.currency)}: ${outcome.status}`,
    { actor: byName || email },
  );
  return { ok: true, recordId: outcome.recordId, status: outcome.status };
}

interface ActContext {
  eventId: string;
  email: string;
  byName: string;
  viewer: { playerId: string | null; isStaff: boolean };
  figures: Figures | null;
}

/** A new record. The side it is recorded as is the session's, and decides whether it settles (rules 1 to 3). */
async function recordOne(
  tx: Tx,
  c: ActContext & { clean: { parties: PaymentParties } & PaymentDetails },
): Promise<{ recordId: string; status: PaymentStatus; parties: PaymentParties; cents: number; currency: string }> {
  const { parties } = c.clean;
  const ids = [parties.fromPlayerId, parties.toPlayerId];
  const inField = await tx.player.findMany({ where: { eventId: c.eventId, id: { in: ids } }, select: { id: true } });
  if (inField.length !== 2) throw new Refusal("Choose two people in this tournament.");

  const side = sideOf(parties, c.viewer);
  const to = nextStatus("new", "record", side);
  if (isRefused(to)) throw new Refusal(to.refused);
  if (!c.figures) throw new Refusal(PAYMENT_LIST_CHANGED);

  let settlementId = "";
  if (settles(to) && writesSettlement(parties)) {
    await assertFits(tx, c.eventId, c.figures, parties, c.clean.cents);
    settlementId = await writeSettlement(tx, c, parties, c.clean.cents);
  }
  const details: PaymentDetails = { cents: c.clean.cents, method: c.clean.method, paidOn: c.clean.paidOn, note: c.clean.note };
  const created = await tx.paymentRecord.create({
    data: {
      eventId: c.eventId,
      ...parties,
      ...details,
      currency: c.figures.currency,
      status: to,
      recordedAs: side as RecordedAs,
      recordedByEmail: c.email,
      recordedByName: c.byName,
      settlementId,
      ...(settles(to) ? { settledAt: new Date(), settledByEmail: c.email, settledByName: c.byName } : {}),
    },
    select: { id: true },
  });
  await tx.paymentRecordChange.create({
    data: {
      eventId: c.eventId,
      recordId: created.id,
      act: "record",
      fromStatus: "new",
      toStatus: to,
      byEmail: c.email,
      byName: c.byName,
      before: "",
      after: detailsSnapshot(details),
    },
  });
  return { recordId: created.id, status: to, parties, cents: details.cents, currency: c.figures.currency };
}

/** An act on a record that exists: the table says where it goes, and the `Settlement` row follows. */
async function moveOne(
  tx: Tx,
  c: ActContext & { act: Exclude<PaymentAct, "record">; stored: Stored; patch: Partial<PaymentDetails> },
): Promise<{ recordId: string; status: PaymentStatus; parties: PaymentParties; cents: number; currency: string }> {
  const s = c.stored;
  const parties: PaymentParties = { fromKind: s.fromKind, fromPlayerId: s.fromPlayerId, toKind: s.toKind, toPlayerId: s.toPlayerId };
  const side = sideOf(parties, c.viewer);
  const to = nextStatus(s.status, c.act, side);
  if (isRefused(to)) throw new Refusal(to.refused);

  const before: PaymentDetails = { cents: s.cents, method: s.method, paidOn: s.paidOn, note: s.note };
  const after: PaymentDetails = { ...before, ...c.patch };
  const changesDetails = detailsSnapshot(after) !== detailsSnapshot(before);
  if ((c.act === "edit" || c.act === "correct") && !changesDetails) throw new Refusal("Nothing was changed.");

  let settlementId = s.settlementId;
  const entering = !settles(s.status) && settles(to);
  const leaving = settles(s.status) && !settles(to);
  if (writesSettlement(parties)) {
    if (entering) {
      if (!c.figures) throw new Refusal(PAYMENT_LIST_CHANGED);
      await assertFits(tx, c.eventId, c.figures, parties, after.cents);
      settlementId = await writeSettlement(tx, c, parties, after.cents);
    } else if (leaving) {
      await tx.settlement.deleteMany({ where: { id: s.settlementId, eventId: c.eventId } });
      settlementId = "";
    } else if (c.act === "correct" && after.cents !== before.cents) {
      if (!c.figures) throw new Refusal(PAYMENT_LIST_CHANGED);
      await assertFits(tx, c.eventId, c.figures, parties, after.cents - before.cents);
      const moved = await tx.settlement.updateMany({
        where: { id: s.settlementId, eventId: c.eventId },
        data: { cents: after.cents },
      });
      // The settle-up this record wrote is gone (the older undo can still remove it by its own id): say so,
      // rather than leave a settled record that reduces nothing.
      if (moved.count !== 1) throw new Refusal(PAYMENT_LIST_CHANGED);
    }
  }

  const currency = s.currency;
  await tx.paymentRecord.update({
    where: { id: s.id },
    data: {
      status: to,
      ...after,
      settlementId,
      ...(entering ? { settledAt: new Date(), settledByEmail: c.email, settledByName: c.byName } : {}),
      ...(leaving ? { settledAt: null, settledByEmail: "", settledByName: "" } : {}),
    },
  });
  await tx.paymentRecordChange.create({
    data: {
      eventId: c.eventId,
      recordId: s.id,
      act: c.act,
      fromStatus: s.status,
      toStatus: to,
      byEmail: c.email,
      byName: c.byName,
      before: detailsSnapshot(before),
      after: detailsSnapshot(after),
    },
  });
  return { recordId: s.id, status: to, parties, cents: after.cents, currency };
}

/** The `Settlement` row the figures read, written only for a record entering `settled`, player to player. */
async function writeSettlement(tx: Tx, c: ActContext, parties: PaymentParties, cents: number): Promise<string> {
  const owed = c.figures?.owed.get(`${parties.fromPlayerId}>${parties.toPlayerId}`);
  const row = await tx.settlement.create({
    data: {
      eventId: c.eventId,
      fromPlayerId: parties.fromPlayerId,
      toPlayerId: parties.toPlayerId,
      cents,
      recordedBy: c.byName || c.email,
      // What the settle-up said was owed between these two, read before the lock (and unchanged inside it).
      owedCents: owed ?? null,
      rulesVersion: moneyRulesVersion(),
    },
    select: { id: true },
  });
  return row.id;
}
