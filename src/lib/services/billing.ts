import Stripe from "stripe";
import { prisma } from "@/lib/db";
import {
  PAYING_STATUSES,
  PLAN_EVENTS,
  checkoutLineItem,
  priceKey,
  subscriptionIdOf,
  subscriptionPrice,
  subscriptionWrite,
  type BillingInterval,
  type StripeSubscriptionLike,
  type SubscriptionWrite,
} from "@/lib/domain/billing";
import { keepsDataForever, type PlanKey, type PricingOverrides } from "@/lib/plans";
import { stripeCouponFor, stripeCouponId, type DiscountRow } from "@/lib/domain/discount";
import { endPaidPlan, liftArchive } from "@/lib/services/club-archive";
import { drainClubWaitlists } from "@/lib/services/waitlist";
import { reportFault } from "@/lib/error-report";
import { golfRegisterForOrganization } from "@/lib/services/organization";
import { golfTermsFor } from "@/lib/domain/golf-terms";

/**
 * Subscription billing through Stripe — the I/O half. The rules are in
 * `domain/billing.ts`; read its header for why this is not golf money.
 *
 * SWITCHED OFF UNTIL CONFIGURED. With no `STRIPE_SECRET_KEY` the app behaves
 * exactly as it did before billing existed: the plan panel says plans are
 * arranged directly and nothing offers to take a card. Turning billing on is
 * setting two environment values, not shipping code.
 */

let client: Stripe | null = null;

/** The Stripe client, or null when billing is not configured. */
export function stripeClient(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return null;
  client ??= new Stripe(key);
  return client;
}

export function billingEnabled(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY?.trim());
}

/** Said when Stripe can't be reached or refuses — nothing was charged either way. */
const STRIPE_DOWN = "Couldn't reach the payment page just now. Nothing was charged — try again in a moment.";

/** Said to anybody who asks to pay for the demo club's plan. */
export const DEMO_NOT_BILLED = "The demo club is on no plan and is never billed.";

/** The club's existing Stripe customer, or a new one recorded on its Subscription row. */
async function customerFor(stripe: Stripe, organizationId: string, email: string | null): Promise<string> {
  const sub = await prisma.subscription.findUnique({
    where: { organizationId },
    select: { providerCustomerId: true },
  });
  if (sub?.providerCustomerId) return sub.providerCustomerId;

  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
  const customer = await stripe.customers.create({
    name: org?.name ?? undefined,
    email: email ?? undefined,
    metadata: { organizationId },
  });
  // Recorded straight away, so a second click cannot create a second customer.
  await prisma.subscription.upsert({
    where: { organizationId },
    create: { organizationId, providerCustomerId: customer.id },
    update: { providerCustomerId: customer.id },
  });
  return customer.id;
}

/**
 * The code's Stripe coupon — found by its id, made the first time a club uses
 * the code. One code is one coupon, so Stripe's own count of redemptions is the
 * code's count, and its cap and expiry are enforced at the payment.
 */
async function couponFor(stripe: Stripe, row: DiscountRow): Promise<string> {
  const id = stripeCouponId(row.code);
  try {
    return (await stripe.coupons.retrieve(id)).id;
  } catch (err) {
    if ((err as { code?: string }).code !== "resource_missing") throw err;
  }
  try {
    return (await stripe.coupons.create(stripeCouponFor(row, new Date()))).id;
  } catch (err) {
    // Two clubs at once: the other request made it first, which is the same coupon.
    if ((err as { code?: string }).code === "resource_already_exists") return id;
    throw err;
  }
}

/**
 * Copy Stripe's count of a code's redemptions onto its row — idempotent, so a
 * retried webhook writes the same number again rather than counting twice.
 */
export async function syncDiscountRedemptions(code: string): Promise<void> {
  const stripe = stripeClient();
  if (!stripe || !code) return;
  try {
    const coupon = await stripe.coupons.retrieve(stripeCouponId(code));
    await prisma.discountCode.updateMany({ where: { code }, data: { timesRedeemed: coupon.times_redeemed } });
  } catch (err) {
    console.error("discount redemption sync failed", code, err);
  }
}

export interface CheckoutRequest {
  /** A code the action has already found usable (`discountRefusal`), or none. */
  discount?: DiscountRow | null;
  organizationId: string;
  plan: PlanKey;
  interval: BillingInterval;
  /** The club's country (or "" ): its region sets the currency and the price. */
  country: string;
  overrides: PricingOverrides;
  email: string | null;
  /** Absolute origin, e.g. https://tourneyhq.club — Stripe needs full URLs. */
  origin: string;
}

/** A Stripe Checkout page for this plan, or a reason it can't be offered. */
export async function checkoutUrl(req: CheckoutRequest): Promise<{ url: string } | { error: string }> {
  // THE DEMO CLUB IS NEVER BILLED (2026-10-24): refused before Stripe is asked anything, so it has
  // no customer, no subscription and no payment page (docs/claude/demo-club.md).
  const org = await prisma.organization.findUnique({ where: { id: req.organizationId }, select: { isDemo: true } });
  if (org?.isDemo) return { error: DEMO_NOT_BILLED };
  const stripe = stripeClient();
  if (!stripe) return { error: "Online payment isn't switched on yet. Contact us to change plan." };

  try {
    const customer = await customerFor(stripe, req.organizationId, req.email);
    const line = checkoutLineItem(req.plan, req.interval, req.country, req.overrides, golfTermsFor(await golfRegisterForOrganization(req.organizationId)));
    // The club and what it bought travel on the SUBSCRIPTION, so every later
    // event about it says which club it is for without trusting anything else.
    // The price with the plan: it still buys that plan after our prices change,
    // and a subscription charged any other has been switched (`planForPrice`).
    const metadata = {
      organizationId: req.organizationId,
      plan: req.plan,
      price: priceKey(line.price_data) ?? "",
      ...(req.discount ? { discountCode: req.discount.code } : {}),
    };
    // Stripe takes a discount OR its own promotion-code box, never both: with
    // our code applied the box would only invite a second one.
    const discount = req.discount
      ? { discounts: [{ coupon: await couponFor(stripe, req.discount) }] }
      : { allow_promotion_codes: true };
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer,
      client_reference_id: req.organizationId,
      line_items: [line],
      subscription_data: { metadata },
      metadata,
      ...discount,
      success_url: `${req.origin}/organization?billing=success#plan`,
      cancel_url: `${req.origin}/organization?billing=cancelled#plan`,
    });
    return session.url ? { url: session.url } : { error: STRIPE_DOWN };
  } catch (err) {
    console.error("stripe checkout failed", err);
    return { error: STRIPE_DOWN };
  }
}

/** Stripe's Billing Portal for this club: change card, see invoices, cancel. */
export async function portalUrl(organizationId: string, origin: string): Promise<{ url: string } | { error: string }> {
  const stripe = stripeClient();
  if (!stripe) return { error: "Online payment isn't switched on yet." };
  const sub = await prisma.subscription.findUnique({
    where: { organizationId },
    select: { providerCustomerId: true },
  });
  if (!sub?.providerCustomerId) return { error: "There's no billing account for this club yet." };
  try {
    const session = await stripe.billingPortal.sessions.create({
      customer: sub.providerCustomerId,
      return_url: `${origin}/organization#plan`,
    });
    return { url: session.url };
  } catch (err) {
    console.error("stripe portal failed", err);
    return { error: "Couldn't open billing just now. Try again in a moment." };
  }
}

/**
 * Write a Stripe subscription's meaning onto the club's Subscription row —
 * and, when a paid plan LAPSES, archive the club's tournaments (`endPaidPlan`);
 * when it is paid again, lift the archive (`domain/club-archive.ts`).
 *
 * ONE TRANSACTION. Par's terms reach a club the moment its plan reads "free",
 * and the sweep runs on a clock that does not wait for this function; a club
 * that is briefly "free and unarchived" is a club whose tournaments the Par
 * sweep could take in the gap. So the stamp and the plan change land together
 * or not at all.
 *
 * Three things it refuses to let an event do, each a real Stripe behaviour:
 *
 *   - A LAPSE OF A SUBSCRIPTION THE CLUB'S PLAN DOES NOT COME FROM changes
 *     nothing: the old cancelled one, arriving after the club resubscribed on
 *     a new one, or after the owner arranged its plan directly, or a checkout a
 *     Par club never paid, which ended nothing (H17 F2). Without this a
 *     paid-up club was put back in the archive by Stripe retrying yesterday's
 *     event.
 *   - A SECOND lapse event (a replay, or `unpaid` followed by `canceled`) keeps
 *     the first instant, and stamps nothing new (`endPaidPlan`).
 *   - A PRICE NOBODY KNOWS gives no plan and takes none (`w.plan` null). The
 *     club's own subscription still has its status kept, so a failed card is
 *     still said; anything else is left exactly as it was.
 *
 * AND A PLAN THAT HOLDS MORE LETS THE WAITING LIST IN, as the owner's form
 * does (H17 F6: a Par club with ten in and five waiting paid for Birdie and
 * the five went on waiting, while the next stranger to enter took a place).
 * After the transaction, once, for the event that actually moved the plan:
 * Stripe sends several about one payment within the second, and the
 * conditional update below lets exactly one of them through.
 */
export async function applySubscriptionWrite(w: SubscriptionWrite): Promise<void> {
  const planMoved = await prisma.$transaction(async (tx) => {
    const organizationId = w.organizationId;
    const row = await tx.subscription.findUnique({
      where: { organizationId },
      select: { providerSubscriptionId: true, status: true, plan: true, lapsedAt: true },
    });
    const holdsPaidPlan = !!row && keepsDataForever(row.plan);
    const fromThisSubscription =
      row?.providerSubscriptionId === w.providerSubscriptionId && PAYING_STATUSES.includes(row.status);
    if (w.lapsedAt && !fromThisSubscription && (holdsPaidPlan || !row?.lapsedAt)) return false;

    const provider = {
      status: w.status,
      provider: "stripe",
      providerCustomerId: w.providerCustomerId,
      providerSubscriptionId: w.providerSubscriptionId,
      currentPeriodEnd: w.currentPeriodEnd,
    };
    if (w.plan === null) {
      if (holdsPaidPlan && fromThisSubscription) await tx.subscription.updateMany({ where: { organizationId }, data: provider });
      return false;
    }
    if (w.lapsedAt) {
      await tx.subscription.upsert({ where: { organizationId }, create: { organizationId, ...provider }, update: provider });
      await endPaidPlan(tx, organizationId, w.lapsedAt);
      return false;
    }

    const moved = await tx.subscription.updateMany({ where: { organizationId, plan: { not: w.plan } }, data: { plan: w.plan } });
    // Paid again: the archive lifts, every tournament carries on as it was.
    if (row?.lapsedAt) await liftArchive(tx, organizationId);
    const data = { ...provider, plan: w.plan };
    await tx.subscription.upsert({ where: { organizationId }, create: { organizationId, ...data }, update: data });
    return !row || moved.count > 0;
  });
  if (planMoved) await drainClubWaitlists(w.organizationId);
}

export interface EventDeps {
  retrieveSubscription: (id: string) => Promise<StripeSubscriptionLike>;
  /** Today's prices (`storedPricingOverrides`): the plan follows the price. */
  prices: () => Promise<PricingOverrides>;
  apply: (w: SubscriptionWrite) => Promise<void>;
}

/**
 * HANDLE ONE STRIPE EVENT — by asking Stripe for the subscription as it is NOW.
 *
 * Never from the event's own copy. Stripe does not promise order, and it
 * retries: a `customer.subscription.updated` from an hour ago can arrive after
 * the `deleted` that followed it. Re-reading the subscription makes every
 * event idempotent and order-proof — whichever arrives, the row ends as Stripe
 * says the subscription is, so a club is never left on a plan it cancelled or
 * locked out of one it paid for.
 *
 * A PRICE NO PLAN HAS is reported and gives no plan ("unknown-price"): the
 * club may be paying for something it is not getting, and only a person can say
 * what. The subscription's id and the price go in the report, nothing about the
 * club.
 *
 * Returns what it did, for the log and the tests.
 */
export async function handleStripeEvent(
  event: { type: string; data: { object: Record<string, unknown> } },
  deps: EventDeps,
): Promise<"ignored" | "no-subscription" | "unrecognised" | "unknown-price" | "applied"> {
  if (!PLAN_EVENTS.has(event.type)) return "ignored";
  const id = subscriptionIdOf(event);
  if (!id) return "no-subscription";
  const sub = await deps.retrieveSubscription(id);
  const write = subscriptionWrite(sub, await deps.prices());
  if (!write) return "unrecognised";
  await deps.apply(write);
  if (write.plan !== null) return "applied";
  const price = subscriptionPrice(sub) ?? "not one plain monthly or yearly price";
  console.error("[billing] a subscription is charged a price no plan has; no plan was changed", sub.id, price);
  await reportFault("A Stripe subscription is charged a price no plan has. No plan was changed.", {
    tags: { kind: "billing-unknown-price" },
    extra: { subscription: sub.id, price },
  });
  return "unknown-price";
}
