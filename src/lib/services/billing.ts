import Stripe from "stripe";
import { prisma } from "@/lib/db";
import {
  PAYING_STATUSES,
  PLAN_EVENTS,
  boughtSomething,
  cannotTellIfPaid,
  checkoutLineItem,
  paymentAtStripe,
  isFirstPaymentState,
  subscriptionIdOf,
  subscriptionWrite,
  type BillingInterval,
  type PaymentAtStripe,
  type StripeSubscriptionLike,
  type SubscriptionWrite,
} from "@/lib/domain/billing";
import type { PlanKey, PricingOverrides } from "@/lib/plans";
import { stripeCouponFor, stripeCouponId, type DiscountRow } from "@/lib/domain/discount";
import { liftArchive } from "@/lib/services/club-archive";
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

/**
 * How long one call to Stripe may take before it is given up (the SDK's own default is 80 seconds).
 * Club settings and Pay ask Stripe while a first payment clears; with Stripe slow they would hang
 * that long. Given up, each caller says what it means: the panel keeps the row's word, Pay and
 * Delete club refuse, and a webhook answers 500 so Stripe sends it again.
 *
 * And the call is made ONCE (`maxNetworkRetries: 0`): the SDK's own default retries a call that timed
 * out twice more, so "8 seconds" would be about 25 a call and over a minute for Pay or Delete club,
 * which ask several. Nothing needs the SDK's retry: Stripe re-sends a webhook itself, and Pay and
 * Delete club say "try again" (second review of #1891).
 */
const STRIPE_TIMEOUT_MS = 8_000;

/** The Stripe client, or null when billing is not configured. */
export function stripeClient(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return null;
  client ??= new Stripe(key, { timeout: STRIPE_TIMEOUT_MS, maxNetworkRetries: 0 });
  return client;
}

export function billingEnabled(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY?.trim());
}

/** Said when Stripe can't be reached or refuses — nothing was charged either way. */
export const STRIPE_DOWN = "Couldn't reach the payment page just now. Nothing was charged — try again in a moment.";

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
    // The club and the plan travel on the SUBSCRIPTION, so every later event
    // about it says which club it is for without trusting anything else.
    const metadata = {
      organizationId: req.organizationId,
      plan: req.plan,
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
      line_items: [
        checkoutLineItem(req.plan, req.interval, req.country, req.overrides, golfTermsFor(await golfRegisterForOrganization(req.organizationId))),
      ],
      subscription_data: { metadata },
      metadata,
      ...discount,
      // CARDS ONLY, asked by the app and not left to the Stripe dashboard (Golf Product Lead, 22 Dec,
      // ruling 6; Apple Pay and Google Pay come under "card"). A card clears on the page; a bank debit
      // leaves the club on Par's limits for days, the week of its medal. Bank debits come back after
      // launch as their own item. The cure for a payment slow to clear stays, for renewals and the portal.
      payment_method_types: ["card"],
      success_url: `${req.origin}/organization?billing=success#plan`,
      cancel_url: `${req.origin}/organization?billing=cancelled#plan`,
    });
    return session.url ? { url: session.url } : { error: STRIPE_DOWN };
  } catch (err) {
    console.error("stripe checkout failed", err);
    return { error: STRIPE_DOWN };
  }
}

/**
 * HAS ANY BILL OF THIS SUBSCRIPTION EVER BEEN PAID (code review of #1891, S1), asked of Stripe only
 * when the latest invoice cannot answer it: unpaid, and not the bill that started the subscription.
 * Stripe goes on raising bills on a subscription that is past due, so the latest is then a renewal
 * whether or not the first was ever paid. One call, for that case only: a card club costs nothing more.
 */
async function withEverPaid(stripe: Stripe, sub: StripeSubscriptionLike): Promise<StripeSubscriptionLike> {
  const invoice = sub.latest_invoice;
  if (!invoice || typeof invoice !== "object" || invoice.status === "paid" || invoice.billing_reason === "subscription_create") return sub;
  const paid = await stripe.invoices.list({ subscription: sub.id, status: "paid", limit: 1 });
  return { ...sub, everPaid: paid.data.length > 0 };
}

/**
 * The subscription AS STRIPE HAS IT NOW, with its latest invoice and, where that is not enough,
 * whether any bill of it was ever paid: what `subscriptionWrite` needs to tell a first payment that
 * has not cleared from a plan that is paid (F-DELAYED-PAY).
 */
export async function subscriptionAsItIs(stripe: Stripe, id: string): Promise<StripeSubscriptionLike> {
  const sub = (await stripe.subscriptions.retrieve(id, { expand: ["latest_invoice"] })) as unknown as StripeSubscriptionLike;
  return withEverPaid(stripe, sub);
}

/** The status of an `incomplete` subscription's first payment, or null for any other (`paymentAtStripe`). */
async function firstIntentStatus(stripe: Stripe, sub: Stripe.Subscription): Promise<string | null> {
  const invoice = sub.latest_invoice;
  if (sub.status !== "incomplete" || !invoice || typeof invoice === "string") return null;
  const payments = invoice.payments?.data ?? [];
  const intent = (payments.find((p) => p.is_default) ?? payments[0])?.payment.payment_intent;
  if (!intent) return null;
  return typeof intent === "string" ? (await stripe.paymentIntents.retrieve(intent)).status : intent.status;
}

/**
 * A PAYMENT THIS CLUB HAS AT STRIPE THAT A NEW PAY MUST NOT GO BESIDE, or null (F-DELAYED-PAY): a
 * first payment on its way or bounced, or a paid plan whose news has not reached our row.
 *
 * Asked of Stripe, not of our row: the row is written by the webhook, and in the seconds before it
 * arrives (or while Stripe holds the subscription `incomplete`, which writes nothing) a second Pay
 * would otherwise be handed a second page, and paying both is paying twice. Every subscription
 * Stripe still holds for the club's customer is read (its default list leaves out cancelled ones,
 * which have nothing left to clear) through `paymentAtStripe`, the same reading the row gets.
 *
 * Throws when Stripe cannot be asked, or answers too little to tell (fail closed): each caller says
 * what that means for it. Pay and Delete club refuse; the plan panel keeps the row's word.
 */
export async function paymentAtStripeFor(organizationId: string): Promise<PaymentAtStripe | null> {
  const stripe = stripeClient();
  if (!stripe) return null;
  const row = await prisma.subscription.findUnique({ where: { organizationId }, select: { providerCustomerId: true } });
  if (!row?.providerCustomerId) return null;
  return paymentAtStripeOf(stripe, row.providerCustomerId, organizationId);
}

/**
 * The same question for a customer already in hand: THE ONE ANSWER to "does a subscription already
 * stand at Stripe for this club" (one rule, one place). #1827's page closing (`whyNotThisPage`) asks
 * it, rather than a second reading of the status alone, once it is rebased on this.
 */
async function paymentAtStripeOf(stripe: Stripe, customer: string, organizationId: string): Promise<PaymentAtStripe | null> {
  const subs = await stripe.subscriptions.list({ customer, limit: 20, expand: ["data.latest_invoice.payments"] });
  for (const sub of subs.data) {
    if (sub.metadata?.organizationId !== organizationId) continue;
    const asItIs = await withEverPaid(stripe, sub as unknown as StripeSubscriptionLike);
    if (cannotTellIfPaid(asItIs)) throw new Error(`stripe subscription ${sub.id} was read without its invoices`);
    const open = paymentAtStripe(asItIs, await firstIntentStatus(stripe, sub));
    if (open) return open;
  }
  return null;
}

/**
 * The first payment the club's ROW says has not cleared (`clearing` or `first_failed`), with the
 * plan's name asked of Stripe; null for any other row, or when Stripe says it has since ended (its
 * news is on its way); `paid` when it has since cleared, which the panel says nothing of. Never throws: when Stripe cannot be asked, the row's own word
 * stands, without the plan's name. For the plan panel and a refused Pay.
 */
export async function firstPaymentOnRow(organizationId: string, status: string | null | undefined): Promise<PaymentAtStripe | null> {
  if (!isFirstPaymentState(status)) return null;
  try {
    return await paymentAtStripeFor(organizationId);
  } catch (err) {
    console.error("stripe first-payment check failed", err);
    return { state: status, plan: null };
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
 * and, when a paid plan LAPSES, archive the club's tournaments; when it is
 * paid again, lift the archive (`domain/club-archive.ts`).
 *
 * ONE TRANSACTION, the archive FIRST in it. Par's terms reach a club the
 * moment its plan reads "free", and the sweep runs on a clock that does not
 * wait for this function; a club that is briefly "free and unarchived" is a
 * club whose tournaments the Par sweep could take in the gap. So the stamp and
 * the plan change land together or not at all.
 *
 * Three things it refuses to let an event do, each a real Stripe behaviour:
 *
 *   - A LATE OR REPLAYED LAPSE of a subscription that is no longer the club's —
 *     the old cancelled one, arriving after the club resubscribed on a new one —
 *     changes nothing. Without this a resubscribed club was put back in the
 *     archive by Stripe retrying yesterday's event.
 *   - A SECOND lapse event (a replay, or `unpaid` followed by `canceled`) keeps
 *     the first instant, and stamps nothing new: a tournament the club made on
 *     Par since is Par's, not the archive's.
 *   - A checkout that expired unpaid (`incomplete_expired`) lifts nothing and
 *     archives nothing.
 */
export async function applySubscriptionWrite(w: SubscriptionWrite): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const row = await tx.subscription.findUnique({
      where: { organizationId: w.organizationId },
      select: { providerSubscriptionId: true, status: true, plan: true, lapsedAt: true },
    });
    // The club's current subscription is another one that is paying, or whose FIRST payment is clearing
    // or bounced (Stripe still holds it): a late lapse of an older one (Stripe retries for days) must
    // not replace it (code review of #1891, M2; HC5g). The plan is not asked of a first payment's row:
    // it is Par, or a plan TourneyHQ's owner gave the club (M4).
    const anotherIsLive =
      !!row?.providerSubscriptionId &&
      row.providerSubscriptionId !== w.providerSubscriptionId &&
      ((row.plan !== "free" && PAYING_STATUSES.includes(row.status)) || isFirstPaymentState(row.status));
    if (anotherIsLive && !PAYING_STATUSES.includes(w.status)) return;

    const archive: { lapsedAt?: Date } = {};
    if (w.lapsedAt) {
      const lapsedAt = row?.lapsedAt ?? w.lapsedAt;
      if (!row?.lapsedAt) {
        // Every tournament the club holds NOW — completed and unfinished alike.
        await tx.event.updateMany({
          where: { organizationId: w.organizationId, archivedAt: null },
          data: { archivedAt: lapsedAt },
        });
      }
      archive.lapsedAt = lapsedAt;
    } else if (PAYING_STATUSES.includes(w.status) && w.plan !== "free" && row?.lapsedAt) {
      // Paid again: the archive lifts, every tournament carries on as it was.
      await liftArchive(tx, w.organizationId);
    }

    // A write that bought nothing (`boughtSomething`) leaves the club as it was before it pressed Pay:
    // no provider mark (a grandfathered club keeps its standing), and the plan and the period end of a
    // row already there untouched (an owner-given plan survives, M4). Only a row made now takes them.
    const bought = boughtSomething(w);
    const paidFor = { plan: w.plan, currentPeriodEnd: w.currentPeriodEnd };
    const data = {
      status: w.status,
      ...(bought ? { provider: "stripe", ...paidFor } : {}),
      providerCustomerId: w.providerCustomerId,
      providerSubscriptionId: w.providerSubscriptionId,
      ...(w.planTermsApply ? { planTermsApply: true } : {}),
      ...archive,
    };
    await tx.subscription.upsert({
      where: { organizationId: w.organizationId },
      create: { organizationId: w.organizationId, ...paidFor, ...data },
      update: data,
    });
  });
}

export interface EventDeps {
  retrieveSubscription: (id: string) => Promise<StripeSubscriptionLike>;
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
 * Returns what it did, for the log and the tests.
 */
export async function handleStripeEvent(
  event: { type: string; data: { object: Record<string, unknown> } },
  deps: EventDeps,
): Promise<"ignored" | "no-subscription" | "unrecognised" | "unread" | "applied"> {
  if (!PLAN_EVENTS.has(event.type)) return "ignored";
  const id = subscriptionIdOf(event);
  if (!id) return "no-subscription";
  const sub = await deps.retrieveSubscription(id);
  const write = subscriptionWrite(sub);
  if (!write && cannotTellIfPaid(sub)) {
    // FAIL CLOSED, AND SAID (HC11, main's decision of 23 Dec): read without its invoices, nothing can
    // tell a first payment still clearing from a paid plan, so the row is left exactly as it is: no
    // plan by the status alone, and never Par over a club that pays. Logged, because a club that has
    // paid and is given no plan is the worst outcome for a secretary: it must be seen, not silent.
    console.error("stripe subscription read without its invoices: the club's plan was left as it is", event.type, sub.id);
    return "unread";
  }
  if (!write) return "unrecognised";
  await deps.apply(write);
  return "applied";
}
