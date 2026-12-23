import {
  PLANS,
  planQuote,
  planTagline,
  type PlanKey,
  type PricingOverrides,
} from "../plans";
import type { GolfWords } from "./golf-terms";
import { minorUnitDigits } from "./money-format";

/**
 * SUBSCRIPTION BILLING — what TourneyHQ charges a club for the SOFTWARE
 * (Ajay, 2026-10-02: "start building the stripe").
 *
 * Not golf money. Hard rule 7 is about the money a FIELD plays for — skins,
 * prizes, settle-ups — which the app works out and writes down and never moves.
 * This is the club paying for its plan, and it runs entirely on Stripe's own
 * hosted pages (Checkout and the Billing Portal): no card number, bank detail
 * or payment form ever touches TourneyHQ.
 *
 * Everything here is pure, so the rules — what can be bought, at what price,
 * and what a Stripe subscription means for a club's plan — are tested without
 * Stripe or a database. The I/O lives in `services/billing.ts`.
 */

/** The plans a club can buy on its own. Par is free; Albatross is "Let's talk". */
export const PURCHASABLE_PLANS: readonly PlanKey[] = ["society", "club"] as const;

export type BillingInterval = "month" | "year";

export function isPurchasablePlan(key: string): key is PlanKey {
  return (PURCHASABLE_PLANS as readonly string[]).includes(key);
}

export function isBillingInterval(v: string): v is BillingInterval {
  return v === "month" || v === "year";
}

/**
 * The line Checkout charges: the app's own price for this plan, interval and
 * currency, in the currency's minor unit.
 *
 * FROM `effectivePrice`, not from a price id configured in Stripe, so there is
 * one price in the system. An owner override or a local price set in the owner
 * console reaches Checkout the moment it reaches the pricing panel — a club is
 * never shown one number and charged another.
 *
 * Every plan currency in `PLAN_CURRENCIES` has two decimal places, so ×100 is
 * the minor unit for all of them. A currency added later without that property
 * must change this, which is why the currency list is checked in the test.
 */
export function checkoutLineItem(
  planKey: PlanKey,
  interval: BillingInterval,
  country: string,
  overrides: PricingOverrides,
  /** The club's golf words — the plan's line on Stripe's page is in its golf too. */
  words: GolfWords,
) {
  const plan = PLANS[planKey];
  // The club's country picks its region, and the region the currency: one reader, as the panel.
  const quote = planQuote(plan, overrides, country);
  const whole = interval === "year" ? quote.yearly : quote.monthly;
  return {
    quantity: 1,
    price_data: {
      currency: quote.currency.toLowerCase(),
      unit_amount: Math.round(whole * 10 ** minorUnitDigits(quote.currency)),
      recurring: { interval },
      product_data: { name: `TourneyHQ ${plan.name}`, description: planTagline(plan, words) },
    },
  };
}

/**
 * What a Stripe subscription status means here.
 *
 * `clearing` and `first_failed` are a FIRST payment that has not cleared (F-DELAYED-PAY): on its way
 * (a bank debit settles days after the page), or bounced. Neither holds a paid plan: the row reads
 * `free` beside them, and Stripe is still holding the subscription, so it is not ended either.
 */
export type ClubBillingStatus = "active" | "trialing" | "past_due" | "unpaid" | "canceled" | FirstPaymentState;

/** A first payment for a plan that has not cleared: on its way, or bounced. */
export type FirstPaymentState = "clearing" | "first_failed";

/** The stored statuses of a first payment that has not cleared. Stripe still holds the subscription. */
export const FIRST_PAYMENT_STATES: readonly string[] = ["clearing", "first_failed"];

export function isFirstPaymentState(status: string | null | undefined): status is FirstPaymentState {
  return FIRST_PAYMENT_STATES.includes(status ?? "");
}

/**
 * A payment Stripe holds for this club's plan that a new Pay must not go beside: a first payment on
 * its way or bounced (`clearing`, `first_failed`), or one that has gone through while its news is
 * still on its way to our row (`paid`: a card, the usual case with cards only; Fable second read,
 * HC3e). `plan` is null when Stripe could not be asked which.
 */
export interface PaymentAtStripe {
  state: FirstPaymentState | "paid";
  plan: PlanKey | null;
}

/**
 * WHAT A CLUB IS TOLD ABOUT A PAYMENT THAT HAS NOT CLEARED (Golf Product Lead, 22 Dec). Every
 * sentence is here and only here; the plan panel and the Pay refusals read them. `{Plan}` is the
 * plan's own name; null (Stripe could not be asked) reads "your new plan". Never "received" before
 * the money has cleared, never a number of days (it differs by bank) and never an amount (Stripe
 * holds it, and our row may not have it before the webhook arrives).
 */
const planWords = (plan: PlanKey | null) => (plan ? PLANS[plan].name : "your new plan");
/**
 * Said to a club whose own row holds a subscription that is not a first payment still to clear: its
 * plan is changed in Manage billing, never bought twice. (The same constant #1827 names.)
 */
export const ALREADY_SUBSCRIBED = "This club already has a subscription — use Manage billing to change it.";
export const PAYMENT_WORDS = {
  /** A second Pay refused while the first payment clears, to the owner and the treasurer alike. */
  stillClearing: (plan: PlanKey | null) =>
    `Your first payment is waiting to clear at the bank, so there is nothing more to pay. Bank payments can take several working days. ${plan ? `Your ${PLANS[plan].name} plan` : "Your new plan"} starts here the day it clears.`,
  /** The plan panel on return from Stripe, for every payment: nothing has cleared yet. */
  backFromStripe:
    "Thanks. Stripe has your payment. Your plan starts here as soon as it clears: usually within a minute for a card, or a few working days for a bank payment.",
  /**
   * The plan panel on every later visit while the first payment clears: a status line, not an alert.
   * `current` is the plan the club is on now, which a payment that has bought nothing leaves as it was
   * (Par, or a plan TourneyHQ's owner gave it: M4, 23 Dec). `enforced` is `limitStatus(org).enforced`,
   * the one question an 11th entry's refusal asks, so the limits clause is said exactly when the club is
   * held to them, never by `planTermsApply` alone (Golf Product Lead, "Grandfathered limits", 23 Dec).
   * Both REQUIRED: a caller that does not know them cannot say the sentence.
   */
  onItsWay: (plan: PlanKey | null, current: PlanKey, enforced: boolean) => {
    const on = PLANS[current].name;
    return `Payment on its way: your first payment for ${planWords(plan)} is clearing at the bank. Until it clears, the club stays on ${on}${enforced ? ` and ${on}'s limits apply` : ""}. There is nothing more to pay.`;
  },
  /** The plan panel after a FIRST payment bounced, in place of the renewal's "update the card"; `current` as above. */
  firstFailed: (plan: PlanKey | null, current: PlanKey) =>
    `Your first payment for ${planWords(plan)} didn't go through, so the club is still on ${PLANS[current].name}. Pay the open bill in Manage billing (a card is quickest) and ${planWords(plan)} starts when it clears.`,
  /** A new Pay refused after a first payment bounced: one subscription, one bill, never charged twice. */
  firstFailedRefusal: (plan: PlanKey | null) =>
    `Your first payment for ${planWords(plan)} didn't go through. Pay that bill in Manage billing rather than starting a new one, so you are never charged twice.`,
  /** A new Pay refused when the payment has gone through and only Stripe's news is still on its way (HC3e). */
  goneThrough: (plan: PlanKey | null) =>
    `Your payment has gone through, so there is nothing more to pay. ${plan ? `Your ${PLANS[plan].name} plan` : "Your new plan"} appears here within a minute.`,
  /** The plan panel on return from Stripe when the plan is already on: the webhook was first (HC10c). */
  planIsOn: (plan: PlanKey) => `Thanks. Your ${PLANS[plan].name} plan is on.`,
} as const;

/** Why a new Pay is refused beside a payment Stripe already holds. */
export function secondPayRefusal(open: PaymentAtStripe): string {
  if (open.state === "paid") return PAYMENT_WORDS.goneThrough(open.plan);
  return open.state === "clearing" ? PAYMENT_WORDS.stillClearing(open.plan) : PAYMENT_WORDS.firstFailedRefusal(open.plan);
}

/** The stored statuses that keep a paid plan. */
export const PAYING_STATUSES: readonly string[] = ["active", "trialing", "past_due"];

/**
 * Stripe's subscription statuses, mapped to the ones this app stores (seven in all, with the two
 * first-payment states `subscriptionWrite` adds from the invoices).
 *
 * `past_due` keeps the plan: a card that failed is a reminder, not a lockout,
 * while Stripe retries it — the owners are shown a notice to update the card.
 * `unpaid` is Stripe GIVING UP after its retries (Ajay, 2026-10-21, decision
 * A8): until then it kept the paid plan for ever. Now it LAPSES the club, as
 * `canceled` does — see `domain/club-archive.ts`. It is stored apart from
 * `canceled` because the subscription still exists at Stripe: paying its open
 * invoice from Manage billing brings it back to `active`.
 *
 * `incomplete_expired` (a checkout that never paid) reads as `canceled` but is
 * NOT a lapse: the club never had the plan, so nothing of its is archived.
 * `incomplete` is a checkout still waiting on its first payment: the club has
 * not bought anything yet, so it stays where it was. `paused` (a trial that
 * ended with no card) keeps the plan as `past_due` does.
 */
export function clubStatusFor(stripeStatus: string): ClubBillingStatus | "pending" {
  switch (stripeStatus) {
    case "active":
      return "active";
    case "trialing":
      return "trialing";
    case "past_due":
    case "paused":
      return "past_due";
    case "unpaid":
      return "unpaid";
    case "canceled":
    case "incomplete_expired":
      return "canceled";
    default:
      return "pending";
  }
}

/** The parts of a Stripe subscription this app reads. */
export interface StripeSubscriptionLike {
  id: string;
  status: string;
  customer: string | { id: string };
  metadata?: Record<string, string> | null;
  /** When it ended, in Unix seconds — the hold counts from here, not from when we heard. */
  ended_at?: number | null;
  canceled_at?: number | null;
  /** Stripe moved the period end onto the items in 2025; read either. */
  current_period_end?: number | null;
  items?: { data?: { current_period_end?: number | null }[] } | null;
  /**
   * The latest invoice, EXPANDED (`subscriptionAsItIs` asks for it). It is how a first payment that
   * has not cleared is told from one that has: Stripe makes a subscription paid by bank debit
   * `active` while that payment is still `processing`, and `past_due` when it bounces, exactly as it
   * does for a club that has paid before. Left as an id or out, nothing can be told, and the write
   * FAILS CLOSED: the row is left alone (`subscriptionWrite` answers null), never given a plan by the
   * status alone and never written to Par (HC11, main's decision of 23 Dec).
   */
  latest_invoice?: string | { billing_reason?: string | null; status?: string | null } | null;
  /**
   * Whether ANY bill of this subscription has ever been paid, asked of Stripe (`subscriptionAsItIs`)
   * only when the latest invoice is unpaid and is not the one that started it. Stripe goes on raising
   * bills on a subscription that is past due, so a first debit that bounced and was never paid is
   * followed by a renewal bill, and the latest invoice alone would then say "has paid before" (code
   * review of #1891, S1; HC4c, HC5f). Left out where it is needed, nothing can be told: fails closed.
   */
  everPaid?: boolean;
}

/**
 * Whether this subscription has NEVER had a bill paid: true, false, or null when that cannot be told
 * from what was read (fail closed). The latest invoice paid is "has paid"; unpaid and the one that
 * started it (`subscription_create`) is "never"; unpaid and a later one (a renewal, a change of plan)
 * is asked of `everPaid`, so a club that paid its first bill and whose renewal bounced has paid
 * before (decision A4), and a club whose first bill never cleared stays never paid a bill later.
 */
function neverPaid(sub: StripeSubscriptionLike): boolean | null {
  const invoice = sub.latest_invoice;
  if (!invoice || typeof invoice !== "object") return null;
  if (invoice.status === "paid") return false;
  if (invoice.billing_reason === "subscription_create") return true;
  return typeof sub.everPaid === "boolean" ? !sub.everPaid : null;
}

/**
 * A subscription that names a club and a plan, in a status that would be written, whose bills were
 * not read well enough to say whether it was ever paid: `subscriptionWrite` leaves the row alone for
 * it, and the caller LOGS it (a club that has paid and is given no plan is the worst outcome for a
 * secretary, so it must be seen), or refuses whatever it was about to hand out.
 */
export function cannotTellIfPaid(sub: StripeSubscriptionLike): boolean {
  if (!sub.metadata?.organizationId?.trim() || !isPurchasablePlan(sub.metadata?.plan?.trim() ?? "")) return false;
  if (clubStatusFor(sub.status) === "pending" || sub.status === "incomplete_expired") return false;
  return neverPaid(sub) === null;
}

/** What to write on the club's Subscription row, or null to leave it alone. */
export interface SubscriptionWrite {
  organizationId: string;
  plan: PlanKey;
  status: ClubBillingStatus;
  providerCustomerId: string;
  providerSubscriptionId: string;
  currentPeriodEnd: Date | null;
  /**
   * Set when a paid subscription LAPSES: the club is on Par's published terms
   * from now on for anything it makes, like any club that signed up to them.
   */
  planTermsApply?: true;
  /**
   * Set when a paid subscription LAPSES (`canceled` after paying, or `unpaid`):
   * the instant it ended. Every tournament the club holds becomes a read-only
   * archive from it (`domain/club-archive.ts`). The service keeps the FIRST one
   * it saw, so a replayed or later event cannot move the archive's end.
   */
  lapsedAt?: Date;
}

/**
 * THE ONE PLACE a Stripe subscription becomes a club's plan.
 *
 * The plan and the club come from the subscription's own metadata, written at
 * checkout — never from anything the browser sent back. A subscription that
 * names no club, or a plan that cannot be bought, is ignored rather than
 * guessed at: a webhook that guesses gives somebody a plan they did not pay
 * for, or takes away one they did.
 */
export function subscriptionWrite(sub: StripeSubscriptionLike, now: Date = new Date()): SubscriptionWrite | null {
  const organizationId = sub.metadata?.organizationId?.trim();
  const planKey = sub.metadata?.plan?.trim() ?? "";
  if (!organizationId || !isPurchasablePlan(planKey)) return null;

  const status = clubStatusFor(sub.status);
  if (status === "pending") return null;

  const periodEnd = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? null;
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const base = {
    organizationId,
    providerCustomerId: customer,
    providerSubscriptionId: sub.id,
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : null,
  };

  /**
   * A checkout that never paid ends nothing: the club returns to where it was,
   * which is Par, and no tournament of its is archived — it never had a paid
   * plan to lapse from.
   *
   * THE SAME FOR A FIRST PAYMENT THAT NEVER CLEARED (F-DELAYED-PAY, ruling 3 of
   * 22 Dec): a bank debit that bounced and that Stripe then gave up on, whether
   * it cancels the subscription or leaves it `unpaid`. The club made nothing
   * under a paid plan's limits, so nothing is kept read-only, nothing lapses,
   * and `planTermsApply` is not written: a grandfathered club stays
   * grandfathered for having tried to pay.
   *
   * "Never cleared" is asked of EVERY bill of the subscription, not the latest
   * (`neverPaid`): a first debit that bounced stays never paid when Stripe
   * raises the next month's bill on it (HC4c, HC5f).
   */
  if (sub.status === "incomplete_expired") return { ...base, plan: "free", status: "canceled" };
  const never = neverPaid(sub);
  // FAIL CLOSED (HC11): bills not read, nothing is written, neither a plan by the status alone nor Par.
  if (never === null) return null;
  if (never && status === "canceled") return { ...base, plan: "free", status: "canceled" };

  /**
   * A FIRST PAYMENT THAT HAS NOT CLEARED HAS BOUGHT NOTHING YET (F-DELAYED-PAY).
   * With a bank debit Stripe makes the subscription `active` at checkout while
   * the money is still `processing`, and `past_due` when it bounces: read by its
   * status alone, the club had the plan days before paying and kept it after
   * the bounce. So the club stays on Par, with Par's limits, until the first
   * invoice is paid (`invoice.paid` or `checkout.session.async_payment_succeeded`
   * brings the paid subscription here). `unpaid` after a first bounce is the same
   * open bill, paid in Manage billing. `plan: "free"` is for a row made now;
   * a row already there keeps the plan it has (`boughtSomething`: an owner-given
   * plan survives a payment that bought nothing, M4).
   */
  if (never) {
    return { ...base, plan: "free", status: status === "active" || status === "trialing" ? "clearing" : "first_failed" };
  }

  /**
   * A LAPSE returns the club to Par for anything it makes from now on, and
   * archives everything it holds (`domain/club-archive.ts`). From Stripe's own
   * end date for a cancelled subscription, not the moment this event was
   * processed, so a retried event cannot move the archive. An `unpaid` one has
   * no end date — it still exists at Stripe — so it lapses from when it is
   * first seen, and the service keeps that first instant.
   */
  if (status === "canceled" || status === "unpaid") {
    const endedSeconds = status === "canceled" ? (sub.ended_at ?? sub.canceled_at ?? null) : null;
    const lapsedAt = endedSeconds ? new Date(endedSeconds * 1000) : now;
    return {
      ...base,
      plan: "free",
      status,
      planTermsApply: true,
      currentPeriodEnd: status === "canceled" ? lapsedAt : base.currentPeriodEnd,
      lapsedAt,
    };
  }
  return { ...base, plan: planKey, status };
}

/**
 * Whether this write is a plan the club paid for, or the lapse of one: what marks a club's row with
 * its payment provider. `enforcementActive` (services/limits.ts) holds a club with a provider to its
 * plan's limits, so a write that bought nothing (a first payment still clearing, bounced, or never
 * cleared, or a checkout that expired unpaid) leaves the mark as it was: a grandfathered club must
 * not lose its standing for having tried to pay (F-DELAYED-PAY, ruling 3). A club on the published
 * terms is held to Par's limits by those terms either way.
 *
 * Nor does such a write change the PLAN of a row that is already there, or its period end: a club on a
 * plan TourneyHQ's owner gave it keeps exactly that plan while a payment clears and if it never does
 * (Golf Product Lead, M4, 23 Dec). When the payment clears, the paid write replaces it.
 */
export function boughtSomething(w: SubscriptionWrite): boolean {
  return w.plan !== "free" || w.lapsedAt !== undefined;
}

/**
 * A PAYMENT STRIPE HOLDS THAT A NEW PAY MUST NOT GO BESIDE, for one subscription as Stripe has it
 * now (its latest invoice expanded), or null: a first payment that has not cleared (an `unpaid` one
 * included: its bill is still open, so a fresh page only once Stripe ENDS it), or a plan that is
 * paid. The same reading as `subscriptionWrite`, so the plan panel, the Pay refusal and the row
 * never disagree about one payment.
 *
 * `firstIntentStatus` is the status of the first invoice's payment, asked of Stripe only for an
 * `incomplete` subscription (null otherwise): Stripe holds one `incomplete` while a bank debit is
 * `processing` as well as after a card was declined. The debit is on its way, and paying again is
 * paying twice; the declined card is not, and the club may try another (#1827).
 */
export function paymentAtStripe(sub: StripeSubscriptionLike, firstIntentStatus: string | null): PaymentAtStripe | null {
  const plan = sub.metadata?.plan?.trim() ?? "";
  if (!sub.metadata?.organizationId?.trim() || !isPurchasablePlan(plan)) return null;
  if (sub.status === "incomplete") return firstIntentStatus === "processing" ? { state: "clearing", plan } : null;
  const write = subscriptionWrite(sub);
  if (!write) return null;
  if (isFirstPaymentState(write.status)) return { state: write.status, plan };
  return write.plan !== "free" && PAYING_STATUSES.includes(write.status) ? { state: "paid", plan } : null;
}

/** The parts of a Stripe payment page (a Checkout Session) this app reads. */
export interface StripePageLike {
  status: string | null;
  /** Stripe's word on the money: `paid` once a card is through; a bank debit completes the page `unpaid`. */
  payment_status?: string | null;
  metadata?: Record<string, string> | null;
}

/**
 * A payment page that is paid, read as the same answer a subscription gives; null for any other page.
 * A page completed by a payment that settles later (a bank debit) is `unpaid` until the money is in, and
 * is never told "has gone through".
 */
export function paymentOnPage(page: StripePageLike): PaymentAtStripe | null {
  if (page.status !== "complete") return null;
  const plan = page.metadata?.plan?.trim() ?? "";
  return { state: page.payment_status === "unpaid" ? "clearing" : "paid", plan: isPurchasablePlan(plan) ? plan : null };
}

/**
 * A PAID PAGE OF THE CLUB, AND THE SUBSCRIPTION IT MADE (when Stripe has made one), read as one answer
 * (the paid-page window, 23 Dec). Stripe makes the subscription as it confirms the page, but its list of
 * the club's subscriptions may not hold it yet, or may hold it `incomplete`: until then the page's own
 * word answers. A subscription in any other state answers for itself, so a page paid long ago whose
 * subscription has since ended or lapsed refuses nothing, and a club that paid, cancelled and buys
 * again is handed its page.
 *
 * `firstIntentStatus` as `paymentAtStripe` takes it: the status of an `incomplete` subscription's first
 * payment, or null when it was not read.
 */
export function paymentOfPaidPage(page: StripePageLike, sub: StripeSubscriptionLike | null, firstIntentStatus: string | null): PaymentAtStripe | null {
  if (!sub) return paymentOnPage(page);
  if (sub.status === "incomplete") return paymentAtStripe(sub, firstIntentStatus) ?? paymentOnPage(page);
  return paymentAtStripe(sub, null);
}

/** The events that can change a club's plan. Everything else is acknowledged and ignored. */
export const PLAN_EVENTS = new Set([
  "checkout.session.completed",
  // A bank debit settles days after the page: Stripe's own word that it cleared, or that it bounced.
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "invoice.paid",
  "invoice.payment_failed",
]);

/** The subscription id an event is about, whatever its shape. */
export function subscriptionIdOf(event: { type: string; data: { object: Record<string, unknown> } }): string | null {
  const o = event.data.object;
  if (event.type.startsWith("customer.subscription.")) return typeof o.id === "string" ? o.id : null;
  // checkout.session and invoice both carry a `subscription` field (an id or an object).
  const s = o.subscription;
  if (typeof s === "string") return s;
  if (s && typeof s === "object" && typeof (s as { id?: unknown }).id === "string") return (s as { id: string }).id;
  // Newer invoice payloads keep it under parent.subscription_details.
  const parent = o.parent as { subscription_details?: { subscription?: unknown } } | undefined;
  const nested = parent?.subscription_details?.subscription;
  return typeof nested === "string" ? nested : null;
}
