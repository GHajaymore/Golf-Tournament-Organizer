import {
  PLANS,
  WORLD_REGION_ID,
  effectiveRegions,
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
  return {
    quantity: 1,
    price_data: {
      ...chargeFor(planKey, interval, country, overrides),
      product_data: { name: `TourneyHQ ${plan.name}`, description: planTagline(plan, words) },
    },
  };
}

/** What a plan costs in a country, in the shape a Stripe price holds it. */
function chargeFor(planKey: PlanKey, interval: BillingInterval, country: string, overrides: PricingOverrides) {
  // The club's country picks its region, and the region the currency: one reader, as the panel.
  const quote = planQuote(PLANS[planKey], overrides, country);
  const whole = interval === "year" ? quote.yearly : quote.monthly;
  return {
    currency: quote.currency.toLowerCase(),
    unit_amount: Math.round(whole * 10 ** minorUnitDigits(quote.currency)),
    recurring: { interval },
  };
}

/** The parts of a Stripe price this app reads. */
export interface StripePriceLike {
  currency?: string | null;
  /** Null on a price Stripe works out from tiers, which no plan here has. */
  unit_amount?: number | null;
  recurring?: { interval?: string | null; interval_count?: number | null } | null;
}

/**
 * A price in one word, "usd:4900:month": what is charged and how often. Null
 * when it is not a plain price charged every month or every year, which no
 * plan here is.
 */
export function priceKey(price: StripePriceLike | null | undefined): string | null {
  const currency = price?.currency?.trim().toLowerCase();
  const interval = price?.recurring?.interval ?? "";
  if (!currency || typeof price?.unit_amount !== "number" || !isBillingInterval(interval)) return null;
  if ((price.recurring?.interval_count ?? 1) !== 1) return null;
  return `${currency}:${price.unit_amount}:${interval}`;
}

/**
 * WHICH PLAN A PRICE BUYS, or null when that is not known (H17 F3).
 *
 * A club changes plan in Stripe's own Manage billing, which moves the PRICE on
 * the subscription and leaves the metadata the checkout wrote. The plan used
 * to be read from that metadata alone, so a club moved from Birdie to Eagle
 * would be charged for Eagle and held to Birdie's field.
 *
 *   1. The price its own checkout charged (`bought`) still buys the plan that
 *      checkout sold, whatever our prices have done since: the terms promise
 *      that a change to our prices does not change a plan already paid for.
 *   2. Any other price is looked up among today's published prices, in every
 *      region. It must belong to exactly ONE plan.
 *   3. Nothing else is guessed. The caller changes no plan and reports it.
 */
export function planForPrice(
  price: string | null,
  bought: { price: string; plan: PlanKey } | null,
  overrides: PricingOverrides,
): PlanKey | null {
  if (!price) return null;
  if (bought && bought.price === price) return bought.plan;
  // One country of each region stands for it; a blank country is quoted as Rest of world.
  const countries = ["", ...effectiveRegions(overrides).flatMap((r) => (r.id === WORLD_REGION_ID ? [] : r.countries.slice(0, 1)))];
  const found = PURCHASABLE_PLANS.filter((plan) =>
    countries.some((country) =>
      (["month", "year"] as const).some((interval) => priceKey(chargeFor(plan, interval, country, overrides)) === price),
    ),
  );
  return found.length === 1 ? found[0] : null;
}

/** What a Stripe subscription status means here. */
export type ClubBillingStatus = "active" | "trialing" | "past_due" | "unpaid" | "canceled";

/** The stored statuses that keep a paid plan. */
export const PAYING_STATUSES: readonly string[] = ["active", "trialing", "past_due"];

/**
 * Stripe's subscription statuses, mapped to the five this app stores.
 *
 * `past_due` keeps the plan: a card that failed is a reminder, not a lockout,
 * while Stripe retries it — the owners are shown a notice to update the card.
 * `unpaid` is Stripe GIVING UP after its retries (Ajay, 2026-10-21, decision
 * A8): until then it kept the paid plan for ever. Now it LAPSES the club, as
 * `canceled` does — see `domain/club-archive.ts`. It is stored apart from
 * `canceled` because the subscription still exists at Stripe: paying its open
 * invoice from Manage billing brings it back to `active`.
 *
 * `incomplete` is a checkout still waiting on its first payment, and
 * `incomplete_expired` one whose first payment never came. Either way the club
 * has bought nothing, so it stays on the plan it has (H17 F2: the expired one
 * was written as Par, which took the plan of a club whose plan the owner had
 * arranged, and left its tournaments to Par's deletion). `paused` (a trial that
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
  items?: { data?: { current_period_end?: number | null; price?: StripePriceLike | null }[] } | null;
}

/** What to write on the club's Subscription row, or null to leave it alone. */
export interface SubscriptionWrite {
  organizationId: string;
  /**
   * The plan the subscription's PRICE buys; null when the price is none this
   * app knows, and then no plan is changed and the fault is reported.
   */
  plan: PlanKey | null;
  status: ClubBillingStatus;
  providerCustomerId: string;
  providerSubscriptionId: string;
  currentPeriodEnd: Date | null;
  /**
   * Set when a paid subscription LAPSES (`canceled` after paying, or `unpaid`):
   * the instant it ended. What that does to the club is `endPaidPlan`'s
   * (`services/club-archive.ts`), the one rule for a paid plan that has ended.
   */
  lapsedAt?: Date;
}

/**
 * THE ONE PLACE a Stripe subscription becomes a club's plan.
 *
 * The club comes from the subscription's own metadata, written at checkout,
 * and the plan from the price it is charged (`planForPrice`) — neither from
 * anything the browser sent back. A subscription that names no club, or was
 * sold as a plan that cannot be bought, is ignored rather than guessed at: a
 * webhook that guesses gives somebody a plan they did not pay for, or takes
 * away one they did.
 */
export function subscriptionWrite(
  sub: StripeSubscriptionLike,
  /** Today's prices, which an unfamiliar price is looked up in. */
  overrides: PricingOverrides,
  now: Date = new Date(),
): SubscriptionWrite | null {
  const organizationId = sub.metadata?.organizationId?.trim();
  const sold = sub.metadata?.plan?.trim() ?? "";
  if (!organizationId || !isPurchasablePlan(sold)) return null;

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
   * A LAPSE returns the club to Par for anything it makes from now on, and
   * archives everything it holds (`endPaidPlan`). From Stripe's own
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
      currentPeriodEnd: status === "canceled" ? lapsedAt : base.currentPeriodEnd,
      lapsedAt,
    };
  }
  const bought = sub.metadata?.price?.trim();
  return { ...base, plan: planForPrice(subscriptionPrice(sub), bought ? { price: bought, plan: sold } : null, overrides), status };
}

/** The one price a subscription is charged. Null when it has none, or more than one line: no plan here is sold so. */
export function subscriptionPrice(sub: StripeSubscriptionLike): string | null {
  const items = sub.items?.data ?? [];
  return items.length === 1 ? priceKey(items[0].price) : null;
}

/** The events that can change a club's plan. Everything else is acknowledged and ignored. */
export const PLAN_EVENTS = new Set([
  "checkout.session.completed",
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
