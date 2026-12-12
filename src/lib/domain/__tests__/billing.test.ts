import { describe, it, expect } from "vitest";
import {
  checkoutLineItem,
  clubStatusFor,
  isPurchasablePlan,
  planForPrice,
  priceKey,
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

const eagle = { currency: "usd", unit_amount: 17500, recurring: { interval: "month", interval_count: 1 } };
const sub = (over: Partial<StripeSubscriptionLike> = {}): StripeSubscriptionLike => ({
  id: "sub_zz",
  status: "active",
  customer: "cus_zz",
  metadata: { organizationId: "org_zz", plan: "club" },
  items: { data: [{ current_period_end: 1_900_000_000, price: eagle }] },
  ...over,
});

describe("which plan a price buys (H17 F3)", () => {
  // The price page, read off by hand: Birdie then Eagle, a month, and ten of them for a year.
  const PAGE: [string, string, number, number][] = [
    ["US", "usd", 49, 175], ["GB", "gbp", 39, 139], ["FR", "eur", 45, 159], ["CA", "cad", 65, 239],
    ["AU", "aud", 75, 269], ["NZ", "nzd", 79, 289], ["ZA", "zar", 899, 3199],
  ];

  it("every published price, by month and by year, is the plan it is printed under", () => {
    for (const [, cur, birdie, eagleMonthly] of PAGE) {
      expect(planForPrice(`${cur}:${birdie * 100}:month`, null, none)).toBe("society");
      expect(planForPrice(`${cur}:${birdie * 1000}:year`, null, none)).toBe("society");
      expect(planForPrice(`${cur}:${eagleMonthly * 100}:month`, null, none)).toBe("club");
      expect(planForPrice(`${cur}:${eagleMonthly * 1000}:year`, null, none)).toBe("club");
    }
  });

  it("what Checkout charges is always a price this reads back as the same plan", () => {
    for (const [country] of PAGE) {
      for (const plan of ["society", "club"] as const) {
        for (const interval of ["month", "year"] as const) {
          expect(planForPrice(priceKey(checkoutLineItem(plan, interval, country, none, us).price_data), null, none)).toBe(plan);
        }
      }
    }
  });

  it("a month is not a year, a pound is not a dollar, and a cent out is nobody's price", () => {
    for (const key of ["usd:4900:year", "gbp:4900:month", "usd:4901:month", null]) expect(planForPrice(key, null, none)).toBeNull();
  });

  it("a price two plans share is not guessed at", () => {
    const same = parsePricingOverrides(JSON.stringify({ plans: { club: { monthly: 49 } } }));
    expect(planForPrice("usd:4900:month", null, same)).toBeNull();
    // Unless it is the very price this club's own checkout sold it a plan at.
    expect(planForPrice("usd:4900:month", { price: "usd:4900:month", plan: "club" }, same)).toBe("club");
  });

  it("the price a club bought at keeps its plan after ours has changed; another plan's price does not", () => {
    const dearer = parsePricingOverrides(JSON.stringify({ plans: { society: { monthly: 59 } } }));
    const bought = { price: "usd:4900:month", plan: "society" as const };
    expect(planForPrice("usd:4900:month", null, dearer)).toBeNull();
    expect(planForPrice("usd:4900:month", bought, dearer)).toBe("society");
    expect(planForPrice("usd:17500:month", bought, dearer)).toBe("club");
  });

  it("only a plain monthly or yearly price has a key", () => {
    expect(priceKey(eagle)).toBe("usd:17500:month");
    expect(priceKey({ ...eagle, recurring: { interval: "month", interval_count: 3 } })).toBeNull();
    expect(priceKey({ ...eagle, recurring: { interval: "week" } })).toBeNull();
    expect(priceKey({ ...eagle, unit_amount: null })).toBeNull();
    expect(priceKey(null)).toBeNull();
  });

  it("a subscription with two lines on it is not one of ours to read", () => {
    const line = { current_period_end: 1_900_000_000, price: eagle };
    expect(subscriptionWrite(sub({ items: { data: [line, line] } }), none)?.plan).toBeNull();
  });
});

describe("what a Stripe subscription means for a club", () => {
  it("an active subscription puts the club on the plan it bought", () => {
    const w = subscriptionWrite(sub(), none)!;
    expect(w).toMatchObject({ organizationId: "org_zz", plan: "club", status: "active", providerCustomerId: "cus_zz", providerSubscriptionId: "sub_zz" });
    expect(w.currentPeriodEnd?.getTime()).toBe(1_900_000_000 * 1000);
  });

  it("a payment Stripe is still retrying keeps the plan and flags it — a reminder, not a lockout", () => {
    const w = subscriptionWrite(sub({ status: "past_due" }), none)!;
    expect(w).toMatchObject({ plan: "club", status: "past_due" });
    expect(w.lapsedAt).toBeUndefined();
  });

  it("Stripe GIVING UP (unpaid) lapses the club, from the moment it is seen (decision A8)", () => {
    const seen = new Date("2026-11-03T10:00:00Z");
    const w = subscriptionWrite(sub({ status: "unpaid" }), none, seen)!;
    expect(w).toMatchObject({ plan: "free", status: "unpaid" });
    expect(w.lapsedAt?.getTime()).toBe(seen.getTime());
  });

  it("a cancelled subscription lapses the club from Stripe's END date, not from when we heard", () => {
    const ended = 1_800_000_000; // Stripe's ended_at, in seconds
    const heard = new Date(ended * 1000 + 5 * 86_400_000);
    const w = subscriptionWrite(sub({ status: "canceled", ended_at: ended }), none, heard)!;
    expect(w).toMatchObject({ plan: "free", status: "canceled" });
    expect(w.lapsedAt?.getTime()).toBe(ended * 1000);
    expect(w.currentPeriodEnd?.getTime()).toBe(ended * 1000);
    // Replayed a week later, the same instant: the archive's end cannot be pushed forward.
    expect(subscriptionWrite(sub({ status: "canceled", ended_at: ended }), none, new Date(heard.getTime() + 7 * 86_400_000))!.lapsedAt?.getTime()).toBe(ended * 1000);
  });

  it("a checkout that expired unpaid changes nothing — the club keeps the plan it had (H17 F2)", () => {
    expect(subscriptionWrite(sub({ status: "incomplete_expired", ended_at: 1_800_000_000 }), none)).toBeNull();
  });

  it("a paid plan that is still running lapses nothing", () => {
    const w = subscriptionWrite(sub({ status: "active" }), none)!;
    expect(w.lapsedAt).toBeUndefined();
  });

  it("a checkout still waiting on its first payment changes nothing", () => {
    expect(subscriptionWrite(sub({ status: "incomplete" }), none)).toBeNull();
  });

  it("refuses to guess: no club, or a plan that can't be bought, writes nothing", () => {
    expect(subscriptionWrite(sub({ metadata: {} }), none)).toBeNull();
    expect(subscriptionWrite(sub({ metadata: { organizationId: "org_zz", plan: "enterprise" } }), none)).toBeNull();
    expect(subscriptionWrite(sub({ metadata: { organizationId: "org_zz", plan: "free" } }), none)).toBeNull();
    expect(subscriptionWrite(sub({ metadata: null }), none)).toBeNull();
  });

  it("reads the customer whether Stripe sends an id or an object", () => {
    expect(subscriptionWrite(sub({ customer: { id: "cus_obj" } }), none)?.providerCustomerId).toBe("cus_obj");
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
    prices: async () => none,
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

  it("does nothing with a subscription that names no club", async () => {
    applied.length = 0;
    const e = { type: "customer.subscription.created", data: { object: { id: "sub_zz" } } };
    expect(await handleStripeEvent(e, deps(sub({ metadata: {} })))).toBe("unrecognised");
    expect(applied).toEqual([]);
  });
});
