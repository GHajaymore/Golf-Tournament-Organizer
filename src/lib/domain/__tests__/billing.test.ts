import { describe, it, expect, vi } from "vitest";
import {
  PAYMENT_WORDS,
  PLAN_EVENTS,
  boughtSomething,
  cannotTellIfPaid,
  checkoutLineItem,
  clubStatusFor,
  paymentAtStripe,
  secondPayRefusal,
  isPurchasablePlan,
  subscriptionIdOf,
  subscriptionWrite,
  type StripeSubscriptionLike,
} from "../billing";
import { PLANS, PLAN_CURRENCIES, effectivePrice, parsePricingOverrides } from "../../plans";
import { handleStripeEvent } from "../../services/billing";
import { golfTermsFor } from "../golf-terms";

const none = parsePricingOverrides(undefined);
const us = golfTermsFor("us");

describe("what Checkout charges", () => {
  it("names the plan in the club's golf", () => {
    expect(checkoutLineItem("society", "month", "US", none, us).price_data.product_data.description).toBe("Leagues and golf groups");
    expect(checkoutLineItem("society", "month", "GB", none, golfTermsFor("uk")).price_data.product_data.description).toBe("Leagues and societies");
  });

  it("is the app's own price, in the minor unit, monthly and yearly", () => {
    const month = checkoutLineItem("society", "month", "US", none, us);
    expect(month.price_data.unit_amount).toBe(Math.round(effectivePrice(PLANS.society, none, "USD") * 100));
    expect(month.price_data.currency).toBe("usd");
    expect(month.price_data.recurring.interval).toBe("month");
    const year = checkoutLineItem("society", "year", "US", none, us);
    expect(year.price_data.unit_amount).toBe(month.price_data.unit_amount * 10);
    expect(year.price_data.product_data.name).toBe(`TourneyHQ ${PLANS.society.name}`);
  });

  it("follows an owner's price override, so the panel and the charge agree", () => {
    const over = parsePricingOverrides(JSON.stringify({ plans: { club: { monthly: 150 } } }));
    expect(checkoutLineItem("club", "month", "US", over, us).price_data.unit_amount).toBe(15000);
  });

  it("charges a set local price in the club's currency, never a converted one", () => {
    const gbp = checkoutLineItem("society", "month", "GB", none, us);
    expect(gbp.price_data.currency).toBe("gbp");
    expect(gbp.price_data.unit_amount).toBe(Math.round(PLANS.society.localMonthly.GBP * 100));
  });

  it("quotes an unpriced currency in dollars", () => {
    expect(checkoutLineItem("society", "month", "JP", none, us).price_data.currency).toBe("usd");
  });

  it("CONTROL: every plan currency has two decimal places, which ×100 assumes", () => {
    const zeroDecimal = new Set(["JPY", "KRW", "VND", "CLP", "ISK", "UGX", "XAF", "XOF"]);
    expect(PLAN_CURRENCIES.filter((c) => zeroDecimal.has(c))).toEqual([]);
  });

  it("sells only Birdie and Eagle online", () => {
    expect(isPurchasablePlan("society")).toBe(true);
    expect(isPurchasablePlan("club")).toBe(true);
    expect(isPurchasablePlan("free")).toBe(false);
    expect(isPurchasablePlan("enterprise")).toBe(false);
    expect(isPurchasablePlan("anything")).toBe(false);
  });
});

/**
 * A subscription as `subscriptionAsItIs` reads it: with its latest invoice. Unless a case says otherwise
 * that is the paid first bill, a club that HAS paid; read without its invoices nothing is written (HC11).
 */
const sub = (over: Partial<StripeSubscriptionLike> = {}): StripeSubscriptionLike => ({
  id: "sub_zz",
  status: "active",
  customer: "cus_zz",
  metadata: { organizationId: "org_zz", plan: "club" },
  items: { data: [{ current_period_end: 1_900_000_000 }] },
  latest_invoice: { billing_reason: "subscription_create", status: "paid" },
  ...over,
});

describe("what a Stripe subscription means for a club", () => {
  it("an active subscription puts the club on the plan it bought", () => {
    const w = subscriptionWrite(sub())!;
    expect(w).toMatchObject({ organizationId: "org_zz", plan: "club", status: "active", providerCustomerId: "cus_zz", providerSubscriptionId: "sub_zz" });
    expect(w.currentPeriodEnd?.getTime()).toBe(1_900_000_000 * 1000);
    expect(w.planTermsApply).toBeUndefined();
  });

  it("a payment Stripe is still retrying keeps the plan and flags it — a reminder, not a lockout", () => {
    const w = subscriptionWrite(sub({ status: "past_due" }))!;
    expect(w).toMatchObject({ plan: "club", status: "past_due" });
    expect(w.lapsedAt).toBeUndefined();
  });

  it("Stripe GIVING UP (unpaid) lapses the club, from the moment it is seen (decision A8)", () => {
    const seen = new Date("2026-11-03T10:00:00Z");
    const w = subscriptionWrite(sub({ status: "unpaid" }), seen)!;
    expect(w).toMatchObject({ plan: "free", status: "unpaid", planTermsApply: true });
    expect(w.lapsedAt?.getTime()).toBe(seen.getTime());
  });

  it("a cancelled subscription lapses the club from Stripe's END date, not from when we heard", () => {
    const ended = 1_800_000_000; // Stripe's ended_at, in seconds
    const heard = new Date(ended * 1000 + 5 * 86_400_000);
    const w = subscriptionWrite(sub({ status: "canceled", ended_at: ended }), heard)!;
    expect(w).toMatchObject({ plan: "free", status: "canceled", planTermsApply: true });
    expect(w.lapsedAt?.getTime()).toBe(ended * 1000);
    expect(w.currentPeriodEnd?.getTime()).toBe(ended * 1000);
    // Replayed a week later, the same instant: the archive's end cannot be pushed forward.
    expect(subscriptionWrite(sub({ status: "canceled", ended_at: ended }), new Date(heard.getTime() + 7 * 86_400_000))!.lapsedAt?.getTime()).toBe(ended * 1000);
  });

  it("a checkout that expired unpaid lapses nothing — the club never had the plan", () => {
    const w = subscriptionWrite(sub({ status: "incomplete_expired", ended_at: 1_800_000_000 }))!;
    expect(w).toMatchObject({ plan: "free", status: "canceled" });
    expect(w.lapsedAt).toBeUndefined();
    expect(w.planTermsApply).toBeUndefined();
  });

  it("a paid plan that is still running lapses nothing and doesn't touch the terms", () => {
    const w = subscriptionWrite(sub({ status: "active" }))!;
    expect(w.lapsedAt).toBeUndefined();
    expect(w.planTermsApply).toBeUndefined();
  });

  it("a checkout still waiting on its first payment changes nothing", () => {
    expect(subscriptionWrite(sub({ status: "incomplete" }))).toBeNull();
  });

  it("refuses to guess: no club, or a plan that can't be bought, writes nothing", () => {
    expect(subscriptionWrite(sub({ metadata: {} }))).toBeNull();
    expect(subscriptionWrite(sub({ metadata: { organizationId: "org_zz", plan: "enterprise" } }))).toBeNull();
    expect(subscriptionWrite(sub({ metadata: { organizationId: "org_zz", plan: "free" } }))).toBeNull();
    expect(subscriptionWrite(sub({ metadata: null }))).toBeNull();
  });

  it("reads the customer whether Stripe sends an id or an object", () => {
    expect(subscriptionWrite(sub({ customer: { id: "cus_obj" } }))?.providerCustomerId).toBe("cus_obj");
  });

  it("maps every Stripe status it knows, and leaves unknown ones pending", () => {
    expect(clubStatusFor("trialing")).toBe("trialing");
    expect(clubStatusFor("paused")).toBe("past_due");
    expect(clubStatusFor("unpaid")).toBe("unpaid");
    expect(clubStatusFor("something_new")).toBe("pending");
  });
});

describe("which subscription an event is about", () => {
  it("reads it from every event shape the webhook handles", () => {
    expect(subscriptionIdOf({ type: "customer.subscription.updated", data: { object: { id: "sub_a" } } })).toBe("sub_a");
    expect(subscriptionIdOf({ type: "checkout.session.completed", data: { object: { subscription: "sub_b" } } })).toBe("sub_b");
    expect(subscriptionIdOf({ type: "invoice.paid", data: { object: { subscription: { id: "sub_c" } } } })).toBe("sub_c");
    expect(
      subscriptionIdOf({ type: "invoice.paid", data: { object: { parent: { subscription_details: { subscription: "sub_d" } } } } }),
    ).toBe("sub_d");
    expect(subscriptionIdOf({ type: "invoice.paid", data: { object: {} } })).toBeNull();
  });
});

describe("handling an event", () => {
  const applied: unknown[] = [];
  const deps = (current: StripeSubscriptionLike) => ({
    retrieveSubscription: async () => current,
    apply: async (w: unknown) => {
      applied.push(w);
    },
  });

  it("ignores events that cannot change a plan", async () => {
    expect(await handleStripeEvent({ type: "charge.succeeded", data: { object: {} } }, deps(sub()))).toBe("ignored");
  });

  it("acts on the subscription AS STRIPE HAS IT NOW, not the event's copy — so a late event can't undo a cancel", async () => {
    applied.length = 0;
    // A stale "updated" whose payload still says active arrives after the cancel.
    const stale = { type: "customer.subscription.updated", data: { object: { id: "sub_zz", status: "active" } } };
    expect(await handleStripeEvent(stale, deps(sub({ status: "canceled" })))).toBe("applied");
    expect(applied[0]).toMatchObject({ plan: "free", status: "canceled" });
  });

  it("read without its invoices, writes nothing and SAYS so: a club that paid and got no plan must be seen (HC11)", async () => {
    applied.length = 0;
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const e = { type: "customer.subscription.updated", data: { object: { id: "sub_zz" } } };
      expect(await handleStripeEvent(e, deps(sub({ latest_invoice: "in_zz" })))).toBe("unread");
      expect(applied, "a subscription read without its invoices was written onto the row").toEqual([]);
      expect(said.mock.calls.map((c) => String(c[0])).join(" | "), "the row was left alone without a word in the log").toMatch(/read without its invoices/);
      // CONTROL: read with them, applied, and nothing is logged.
      said.mockClear();
      expect(await handleStripeEvent(e, deps(sub()))).toBe("applied");
      expect(said).not.toHaveBeenCalled();
    } finally {
      said.mockRestore();
    }
  });

  it("does nothing with a subscription that names no club", async () => {
    applied.length = 0;
    const e = { type: "customer.subscription.created", data: { object: { id: "sub_zz" } } };
    expect(await handleStripeEvent(e, deps(sub({ metadata: {} })))).toBe("unrecognised");
    expect(applied).toEqual([]);
  });
});

/**
 * F-DELAYED-PAY: a FIRST payment that has not cleared buys nothing yet. Worked from Stripe's own
 * account of a bank debit (billing/subscriptions/overview, "Payment methods with delayed payment
 * confirmation"), not from the code: the subscription is `active` while the first invoice is still
 * open, `past_due` when the debit bounces, then `canceled` or `unpaid` when Stripe gives up. The
 * whole journey through the webhook is `a-bank-payment-gives-the-plan-only-when-it-clears.audit.test.ts`.
 */
describe("a first payment that has not cleared", () => {
  const first = (status: string) => ({ billing_reason: "subscription_create", status });
  const renewal = (status: string) => ({ billing_reason: "subscription_cycle", status });

  it("on its way (active, first invoice open): Par, said as clearing, and nothing lapses or changes the terms", () => {
    const w = subscriptionWrite(sub({ status: "active", latest_invoice: first("open") }))!;
    expect(w).toMatchObject({ plan: "free", status: "clearing", providerSubscriptionId: "sub_zz" });
    expect(w.lapsedAt).toBeUndefined();
    expect(w.planTermsApply).toBeUndefined();
  });

  it("bounced (past_due, or unpaid when Stripe gives up but keeps it): Par, said as a first payment that failed, no lapse", () => {
    for (const status of ["past_due", "unpaid"]) {
      const w = subscriptionWrite(sub({ status, latest_invoice: first("open") }), new Date("2027-02-01T00:00:00Z"))!;
      expect(w, status).toMatchObject({ plan: "free", status: "first_failed" });
      expect(w.lapsedAt, status).toBeUndefined();
      expect(w.planTermsApply, status).toBeUndefined();
    }
  });

  it("cancelled by Stripe before it ever cleared: ended, as a checkout that expired unpaid, never a lapse", () => {
    const w = subscriptionWrite(sub({ status: "canceled", ended_at: 1_800_000_000, latest_invoice: first("open") }))!;
    expect(w).toMatchObject({ plan: "free", status: "canceled" });
    expect(w.lapsedAt).toBeUndefined();
    expect(w.planTermsApply).toBeUndefined();
  });

  it("CONTROL: cleared, the plan is there; a renewal on its way or bounced, after a paid bill, keeps the plan (A4)", () => {
    expect(subscriptionWrite(sub({ status: "active", latest_invoice: first("paid") }))).toMatchObject({ plan: "club", status: "active" });
    expect(subscriptionWrite(sub({ status: "active", latest_invoice: renewal("open"), everPaid: true }))).toMatchObject({ plan: "club", status: "active" });
    expect(subscriptionWrite(sub({ status: "past_due", latest_invoice: renewal("open"), everPaid: true }))).toMatchObject({ plan: "club", status: "past_due" });
    // And Stripe giving up on that renewal lapses a club that paid (A8).
    expect(subscriptionWrite(sub({ status: "unpaid", latest_invoice: renewal("open"), everPaid: true }))).toMatchObject({ plan: "free", status: "unpaid", planTermsApply: true });
  });

  it("never paid a bill, a bill later: the first payment's state however many bills Stripe raised since (S1, HC4c, HC5f)", () => {
    for (const [status, stored] of [["past_due", "first_failed"], ["unpaid", "first_failed"], ["active", "clearing"]] as const) {
      const w = subscriptionWrite(sub({ status, latest_invoice: renewal("open"), everPaid: false }), new Date("2027-02-01T00:00:00Z"))!;
      expect(w, status).toMatchObject({ plan: "free", status: stored });
      expect(w.lapsedAt, status).toBeUndefined();
      expect(w.planTermsApply, status).toBeUndefined();
    }
    const ended = subscriptionWrite(sub({ status: "canceled", ended_at: 1_800_000_000, latest_invoice: renewal("void"), everPaid: false }))!;
    expect(ended).toMatchObject({ plan: "free", status: "canceled" });
    expect(ended.lapsedAt).toBeUndefined();
  });

  it("FAILS CLOSED: read without what tells a paid bill from an unpaid one, nothing is written, a plan nor Par (HC11, HC11b)", () => {
    for (const status of ["active", "past_due", "unpaid", "canceled"]) {
      // The invoice an id, or not there at all; or a later bill unpaid with nobody asked whether any bill was paid.
      for (const latest_invoice of ["in_zz", null, undefined, renewal("open")] as const) {
        const read = sub({ status, latest_invoice });
        expect(subscriptionWrite(read), `${status} ${JSON.stringify(latest_invoice)}`).toBeNull();
        expect(cannotTellIfPaid(read), `${status} ${JSON.stringify(latest_invoice)}`).toBe(true);
      }
    }
    // CONTROL: what needs no invoice is still told, and is not "cannot tell".
    expect(subscriptionWrite(sub({ status: "incomplete_expired", latest_invoice: "in_zz" }))).toMatchObject({ plan: "free", status: "canceled" });
    expect(cannotTellIfPaid(sub({ status: "incomplete", latest_invoice: "in_zz" }))).toBe(false);
    expect(cannotTellIfPaid(sub({ metadata: {}, latest_invoice: "in_zz" }))).toBe(false);
    expect(cannotTellIfPaid(sub())).toBe(false);
  });

  it("what a second Pay is told: the same reading, and an incomplete subscription only while its debit is processing", () => {
    expect(paymentAtStripe(sub({ status: "active", latest_invoice: first("open") }), null)).toEqual({ state: "clearing", plan: "club" });
    expect(paymentAtStripe(sub({ status: "past_due", latest_invoice: first("open") }), null)).toEqual({ state: "first_failed", plan: "club" });
    expect(paymentAtStripe(sub({ status: "incomplete", latest_invoice: first("open") }), "processing")).toEqual({ state: "clearing", plan: "club" });
    // A declined card leaves it incomplete too: the club may try another card.
    expect(paymentAtStripe(sub({ status: "incomplete", latest_invoice: first("open") }), "requires_payment_method")).toBeNull();
    // A card that went through before our row heard of it: refused too, in its own words (HC3e).
    expect(paymentAtStripe(sub({ status: "active", latest_invoice: first("paid") }), null)).toEqual({ state: "paid", plan: "club" });
    // Unpaid after a first bounce still holds an open bill: refused (HC5e). Only an ENDED one lets a fresh page out.
    expect(paymentAtStripe(sub({ status: "unpaid", latest_invoice: first("open") }), null)).toEqual({ state: "first_failed", plan: "club" });
    expect(paymentAtStripe(sub({ status: "canceled", latest_invoice: first("open") }), null)).toBeNull();
    expect(paymentAtStripe(sub({ status: "incomplete_expired", latest_invoice: first("open") }), null)).toBeNull();
    expect(secondPayRefusal({ state: "clearing", plan: "club" })).toBe(PAYMENT_WORDS.stillClearing("club"));
    expect(secondPayRefusal({ state: "first_failed", plan: "club" })).toBe(PAYMENT_WORDS.firstFailedRefusal("club"));
    expect(secondPayRefusal({ state: "paid", plan: "club" })).toBe(`Your payment has gone through, so there is nothing more to pay. Your ${PLANS.club.name} plan appears here within a minute.`);
    expect(secondPayRefusal({ state: "paid", plan: "club" })).not.toMatch(/bank|working days/);
    expect(PAYMENT_WORDS.planIsOn("club")).toBe(`Thanks. Your ${PLANS.club.name} plan is on.`);
  });

  it("the words name the plan, or say 'your new plan' when Stripe could not be asked, and never 'received'", () => {
    expect(PAYMENT_WORDS.onItsWay("club", "free", true)).toContain(`your first payment for ${PLANS.club.name} is clearing`);
    expect(PAYMENT_WORDS.stillClearing(null)).toContain("Your new plan starts here the day it clears.");
    expect(PAYMENT_WORDS.firstFailed(null, "free")).toContain("Your first payment for your new plan didn't go through");
    const all = [
      PAYMENT_WORDS.backFromStripe,
      ...(["club", null] as const).flatMap((p) => [
        PAYMENT_WORDS.stillClearing(p),
        PAYMENT_WORDS.onItsWay(p, "free", true),
        PAYMENT_WORDS.onItsWay(p, "free", false),
        PAYMENT_WORDS.firstFailed(p, "free"),
        PAYMENT_WORDS.firstFailedRefusal(p),
        PAYMENT_WORDS.goneThrough(p),
      ]),
      PAYMENT_WORDS.planIsOn("club"),
    ];
    for (const words of all) expect(words).not.toMatch(/received|someone|error/i);
  });

  it("the club stays on the plan it is on, named, and is told of its limits exactly when it is held to them (M4, Grandfathered limits)", () => {
    // Worked from the ruling's sentences, not from the function.
    const par = PLANS.free.name;
    const eagle = PLANS.club.name;
    const birdie = PLANS.society.name;
    expect(PAYMENT_WORDS.onItsWay("society", "free", true)).toBe(
      `Payment on its way: your first payment for ${birdie} is clearing at the bank. Until it clears, the club stays on ${par} and ${par}'s limits apply. There is nothing more to pay.`,
    );
    expect(PAYMENT_WORDS.onItsWay("society", "free", false)).toBe(
      `Payment on its way: your first payment for ${birdie} is clearing at the bank. Until it clears, the club stays on ${par}. There is nothing more to pay.`,
    );
    expect(PAYMENT_WORDS.onItsWay("society", "club", true)).toContain(`the club stays on ${eagle} and ${eagle}'s limits apply.`);
    expect(PAYMENT_WORDS.onItsWay("society", "club", false)).not.toMatch(/limits apply|\bPar\b/);
    expect(PAYMENT_WORDS.firstFailed("society", "club")).toBe(
      `Your first payment for ${birdie} didn't go through, so the club is still on ${eagle}. Pay the open bill in Manage billing (a card is quickest) and ${birdie} starts when it clears.`,
    );
  });

  it("a write that bought nothing does not mark the club as paying through Stripe, so a grandfathered club keeps its standing", () => {
    const at = new Date("2027-02-01T00:00:00Z");
    for (const s of [sub({ status: "active", latest_invoice: first("open") }), sub({ status: "past_due", latest_invoice: first("open") }), sub({ status: "canceled", latest_invoice: first("open") }), sub({ status: "incomplete_expired" })]) {
      expect(boughtSomething(subscriptionWrite(s, at)!), s.status).toBe(false);
    }
    // CONTROL: a paid plan, and the lapse of one, do.
    expect(boughtSomething(subscriptionWrite(sub({ status: "active", latest_invoice: first("paid") }), at)!)).toBe(true);
    expect(boughtSomething(subscriptionWrite(sub({ status: "canceled", ended_at: 1_800_000_000 }), at)!)).toBe(true);
  });

  it("Stripe's word that a bank debit cleared or bounced is one the webhook acts on", () => {
    expect(PLAN_EVENTS.has("checkout.session.async_payment_succeeded")).toBe(true);
    expect(PLAN_EVENTS.has("checkout.session.async_payment_failed")).toBe(true);
  });
});
