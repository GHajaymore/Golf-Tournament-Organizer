import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * HARD CASES, WRITTEN BEFORE THE CURE: F-DELAYED-PAY, "delayed card payments are checked before any
 * club pays" (QA gate of 18 Dec on #1827, conditions (b) and (c); done means: "In test mode, a
 * payment that clears days later gives the club its plan only when it clears. Until then a second
 * payment page is refused and says the first is still waiting.").
 *
 * This is the club paying TourneyHQ for its PLAN, through Stripe's own pages. It is not player money
 * and nothing here moves any (Hard rule 7 is about a field's money). No real account, key or
 * dashboard is touched: Stripe is the test-mode stand-in in `stand-in-stripe.ts`.
 *
 * THE FAULT ON MAIN. `subscriptionWrite` (domain/billing.ts) reads only the subscription's `status`.
 * With a payment method that settles later (SEPA, ACH, Bacs debit), Stripe makes the subscription
 * `active` at checkout while the first payment is still `processing`, so the webhook gives the club
 * its paid plan before any money has cleared. If the debit then fails, Stripe moves it to `past_due`,
 * which `PAYING_STATUSES` keeps, so the club keeps a plan it never paid for until Stripe gives up, and
 * then the lapse archives every tournament it holds, as if a paying club had stopped paying. And
 * nothing says "your first payment is still on its way": a second Pay is either handed a second
 * payment page (before the webhook) or told "use Manage billing" (after it).
 * `checkoutUrl` names no `payment_method_types`, so which methods Checkout offers is the Stripe
 * dashboard's setting, which nobody here has seen (condition (c)).
 *
 * Each case walks it as it happens: the secretary presses Pay through the real action, pays on the
 * (stand-in) page, Stripe sends its events to the real webhook route, the real service writes the
 * real row, and the club's plan is read by the app's own reader (`limitStatus`). Cases marked RED ON
 * MAIN are the fault and go green with the cure; cases marked CONTROL are green on main and must
 * stay green, so a cure that refuses too much is caught as surely as one that refuses too little.
 * The table, with the reason each red is the fault: hard-cases-delayed-pay-2026-12-22.md in the
 * team's notes.
 *
 * Fixture rows carry the zz-audit-delayed-pay mark, invented names and example.invalid addresses,
 * and are deleted in a finally.
 *
 *   npx vitest run --config vitest.audit.config.ts a-bank-payment
 */

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers({ host: "localhost:3000", "x-forwarded-proto": "http" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("stripe", async () => ({ default: (await import("./stand-in-stripe")).StandInStripe }));

import { createSession } from "@/lib/auth";
import { startCheckout, type BillingResult } from "@/app/actions/billing";
import { POST } from "@/app/api/stripe/webhook/route";
import { limitStatus } from "@/lib/services/limits";
import {
  WEBHOOK_SIGNATURE,
  change,
  clubAlreadyPaying,
  debitClears,
  debitFails,
  misses,
  payOnPage,
  renewalDebitStarted,
  resetWorld,
  rows,
  snapshot,
  stripeCancels,
  type StripeRow,
} from "./stand-in-stripe";

const prisma = new PrismaClient();
const MARK = "zz-audit-delayed-pay";
const email = (who: string) => `${MARK}-${who}@example.invalid`;
/** Done means: "says the first is still waiting". The exact words are the Golf Product Lead's (table, Q1). */
const STILL_WAITING = /wait/i;

const saved = { key: process.env.STRIPE_SECRET_KEY, secret: process.env.STRIPE_WEBHOOK_SECRET };

interface Club {
  who: string;
  orgId: string;
  ownerId: string;
  treasurerId: string;
  eventId: string;
}

async function scrub() {
  const clubs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: `${MARK}-` } } });
}

/** An invented club on Par, its owner and its treasurer (an admin), and one live tournament. */
async function club(who: string): Promise<Club> {
  const person = (role: string, name: string) =>
    // A proved address: `createSession` makes no session for one nobody has proved.
    prisma.user.create({ data: { email: email(`${who}-${role}`), name, password: "x", emailVerifiedAt: new Date() } });
  const owner = await person("owner", `Owner ${who}`);
  const treasurer = await person("treasurer", `Treasurer ${who}`);
  const org = await prisma.organization.create({
    data: {
      name: `${MARK} ${who}`,
      kind: "club",
      country: "IE",
      currency: "EUR",
      timeZone: "Europe/Dublin",
      locale: "en-IE",
      members: { create: [{ userId: owner.id, role: "owner" }, { userId: treasurer.id, role: "admin" }] },
    },
  });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} ${who} spring medal`,
      status: "live",
      shape: "single",
      dates: "Sundays",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-${who}-${process.pid}`,
    },
  });
  return { who, orgId: org.id, ownerId: owner.id, treasurerId: treasurer.id, eventId: event.id };
}

/** Somebody at the club presses Pay for Society, monthly, on Club settings → Your plan. */
async function pressPay(userId: string): Promise<BillingResult> {
  jar.clear();
  expect(await createSession(userId), "the fixture's sign-in was refused").toBe(true);
  const result = await startCheckout("society", "month", "");
  // `checkoutUrl` answers any Stripe error with "Couldn't reach the payment page": a question the
  // stand-in cannot answer must not pass for a refusal.
  expect(misses, `the app asked the stand-in Stripe something it cannot answer (add it there): ${misses.join(", ")}`).toEqual([]);
  return result;
}

/** The page the last press was handed, read from Stripe. */
function pageHandedOut(result: BillingResult): StripeRow {
  expect(result, "the first press was not handed a payment page").toMatchObject({ ok: true });
  const url = result.ok ? result.url : "";
  const page = rows("checkout.session", (s) => s.url === url)[0];
  expect(page, `no page at Stripe has the url ${url}`).toBeDefined();
  return page;
}

const openPages = (customer: unknown) => rows("checkout.session", (s) => s.customer === customer && s.status === "open");

let eventSeq = 0;
/** Stripe sends one event to the real webhook route. An object passed in is a copy kept from earlier: a late or replayed event. */
async function stripeSends(type: string, object: string | StripeRow): Promise<void> {
  const body = JSON.stringify({
    id: `evt_test_zz${(eventSeq += 1).toString(36)}`,
    object: "event",
    api_version: "2025-08-27.basil",
    livemode: false,
    created: Math.floor(Date.now() / 1000),
    type,
    data: { object: typeof object === "string" ? snapshot(object) : object },
  });
  const res = await POST(new Request("http://localhost/api/stripe/webhook", { method: "POST", body, headers: { "stripe-signature": WEBHOOK_SIGNATURE } }));
  expect(misses, `the app asked the stand-in Stripe something it cannot answer (add it there): ${misses.join(", ")}`).toEqual([]);
  expect(res.status, `the webhook answered ${type} with ${res.status}: ${await res.clone().text()}`).toBe(200);
}

/** The club's plan as the app reads it (`limitStatus`, from the Subscription row; no row is Par). */
const planOf = async (c: Club) => (await limitStatus(c.orgId)).plan;
const subscriptionRow = (c: Club) => prisma.subscription.findUnique({ where: { organizationId: c.orgId } });
const archivedAt = async (c: Club) => (await prisma.event.findUnique({ where: { id: c.eventId }, select: { archivedAt: true } }))?.archivedAt ?? null;

/**
 * The secretary pays by bank debit; Stripe completes the page with the payment still on its way.
 * `told`: Stripe's events at checkout have reached the webhook (they normally do within seconds).
 */
async function bankDebitOnItsWay(c: Club, subscriptionWhileWaiting: "active" | "incomplete", told: boolean) {
  const page = pageHandedOut(await pressPay(c.ownerId));
  const paid = payOnPage(page.id, "bank-debit", subscriptionWhileWaiting);
  const atCheckout = { page: snapshot(page.id), subscription: snapshot(paid.subscription) };
  if (told) {
    await stripeSends("checkout.session.completed", page.id);
    await stripeSends("customer.subscription.created", paid.subscription);
  }
  return { page, customer: page.customer, ...paid, atCheckout };
}

beforeAll(async () => {
  process.env.STRIPE_SECRET_KEY = "sk_test_zz_stand_in_not_a_key";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_zz_stand_in";
  resetWorld();
  await scrub();
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    resetWorld();
    process.env.STRIPE_SECRET_KEY = saved.key;
    process.env.STRIPE_WEBHOOK_SECRET = saved.secret;
    if (saved.key === undefined) delete process.env.STRIPE_SECRET_KEY;
    if (saved.secret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    await prisma.$disconnect();
  }
});

describe("a club paying for its plan by bank debit", () => {
  it("HC1 (RED ON MAIN): while the first payment is still clearing, the club is not on the plan it has not paid for", async () => {
    const c = await club("hc1");
    const debit = await bankDebitOnItsWay(c, "active", true);
    // Stripe retries an event it is not sure arrived: the same news twice changes nothing.
    await stripeSends("checkout.session.completed", debit.atCheckout.page);
    expect(rows("payment_intent", (p) => p.id === debit.paymentIntent)[0].status, "the fixture: the debit is on its way").toBe("processing");
    expect(
      await planOf(c),
      "the club was given Society at checkout, while its first bank payment is still processing: nothing has been paid yet",
    ).toBe("free");
  });

  it("HC1b (CONTROL): a subscription Stripe holds as incomplete while the debit clears gives no plan either", async () => {
    const c = await club("hc1b");
    await bankDebitOnItsWay(c, "incomplete", true);
    expect(await planOf(c)).toBe("free");
  });

  it("HC2 (CONTROL): the plan arrives when the debit clears, told by invoice.paid alone", async () => {
    const c = await club("hc2");
    const debit = await bankDebitOnItsWay(c, "active", true);
    debitClears(debit.subscription);
    await stripeSends("invoice.paid", debit.invoice);
    expect(await planOf(c), "the debit cleared and Stripe said so, but the club is not on Society").toBe("society");
    const sub = await subscriptionRow(c);
    // One absolute row: the period Stripe set at checkout, to the second (a debit clearing later does not move it).
    expect(sub).toMatchObject({ status: "active", providerSubscriptionId: debit.subscription });
    expect(sub?.currentPeriodEnd?.getTime()).toBe(debit.periodEnd * 1000);
  });

  it("HC2b (CONTROL): the plan arrives when the debit clears, told by checkout.session.async_payment_succeeded alone", async () => {
    // Stripe's own guide for a delayed method on Checkout: fulfil on this event. Which events the
    // live endpoint is sent is the dashboard's setting, not seen here (table, Q4).
    const c = await club("hc2b");
    const debit = await bankDebitOnItsWay(c, "active", false);
    await stripeSends("checkout.session.completed", debit.page.id);
    debitClears(debit.subscription);
    await stripeSends("checkout.session.async_payment_succeeded", debit.page.id);
    expect(await planOf(c), "the debit cleared and Checkout said so, but the club is not on Society").toBe("society");
  });

  it("HC3 (RED ON MAIN): a second Pay while the first debit clears is refused, saying the first is still waiting, to the owner and to the treasurer", async () => {
    const c = await club("hc3");
    const debit = await bankDebitOnItsWay(c, "active", true);
    for (const [who, userId] of [["owner", c.ownerId], ["treasurer", c.treasurerId]] as const) {
      const again = await pressPay(userId);
      expect(again.ok, `the ${who} was handed a second payment page while the first payment is clearing: the club can pay twice`).toBe(false);
      expect(openPages(debit.customer), `a payment page is left open at Stripe after the ${who}'s refused press`).toEqual([]);
      expect(again.ok ? "" : again.error, `the ${who} is not told the first payment is still on its way`).toMatch(STILL_WAITING);
    }
  });

  it("HC3b (RED ON MAIN): before Stripe's news reaches us, a second Pay is still refused, saying the first is still waiting", async () => {
    const c = await club("hc3b");
    const debit = await bankDebitOnItsWay(c, "active", false);
    const again = await pressPay(c.ownerId);
    expect(again.ok, "a second payment page was handed out while the first bank payment is clearing: the club can pay twice").toBe(false);
    expect(openPages(debit.customer), "a payment page is left open at Stripe after the refused press").toEqual([]);
    expect(again.ok ? "" : again.error, "the secretary is not told the first payment is still on its way").toMatch(STILL_WAITING);
  });

  it("HC3c (RED ON MAIN): the same when Stripe holds the subscription as incomplete while the debit clears", async () => {
    // #1827 lets an `incomplete` subscription through on purpose, so a declined CARD can be tried
    // again. A debit that is `processing` is not declined: it is on its way, and paying again is twice.
    const c = await club("hc3c");
    const debit = await bankDebitOnItsWay(c, "incomplete", false);
    const again = await pressPay(c.ownerId);
    expect(again.ok, "a second payment page was handed out while the first bank payment is clearing: the club can pay twice").toBe(false);
    expect(openPages(debit.customer)).toEqual([]);
    expect(again.ok ? "" : again.error).toMatch(STILL_WAITING);
  });

  it("HC3d (CONTROL): a page somebody left unpaid, closed by Stripe, does not stop the club paying", async () => {
    const c = await club("hc3d");
    const first = pageHandedOut(await pressPay(c.ownerId));
    change(first.id, { status: "expired" });
    const again = await pressPay(c.ownerId);
    expect(again, "a club that never paid is refused a payment page").toMatchObject({ ok: true });
  });

  it("HC4 (RED ON MAIN): a debit that bounces days later leaves the club on Par, whatever order Stripe's news comes in", async () => {
    const c = await club("hc4");
    const debit = await bankDebitOnItsWay(c, "active", true);
    debitFails(debit.subscription);
    await stripeSends("invoice.payment_failed", debit.invoice);
    await stripeSends("customer.subscription.updated", debit.subscription);
    await stripeSends("checkout.session.async_payment_failed", debit.page.id);
    // Late and replayed news from checkout day, carrying that day's "active".
    await stripeSends("customer.subscription.created", debit.atCheckout.subscription);
    await stripeSends("checkout.session.completed", debit.atCheckout.page);
    expect(await planOf(c), "the first bank payment failed, but the club is still on Society: it never paid").toBe("free");
    expect(await archivedAt(c), "the club's tournament was archived over a payment that never cleared").toBeNull();
  });

  it("HC5 (RED ON MAIN): when Stripe gives up on that first payment, the club's tournaments are not archived: it never had a paid plan to lapse from", async () => {
    const c = await club("hc5");
    const debit = await bankDebitOnItsWay(c, "active", true);
    debitFails(debit.subscription);
    await stripeSends("invoice.payment_failed", debit.invoice);
    await stripeSends("customer.subscription.updated", debit.subscription);
    stripeCancels(debit.subscription);
    await stripeSends("customer.subscription.deleted", debit.subscription);
    expect(await archivedAt(c), "a club whose first payment never cleared had its live tournament locked read-only as a lapsed paid club").toBeNull();
    const sub = await subscriptionRow(c);
    expect(sub?.lapsedAt ?? null, "the club is recorded as a paid plan that lapsed").toBeNull();
    expect(await planOf(c)).toBe("free");
  });
});

describe("the controls: paying by card, and a club that already pays", () => {
  it("HC6 (CONTROL): a card settles on the page, the plan is there at once, and a second Pay is refused", async () => {
    const c = await club("hc6");
    const page = pageHandedOut(await pressPay(c.ownerId));
    const paid = payOnPage(page.id, "card");
    await stripeSends("checkout.session.completed", page.id);
    await stripeSends("customer.subscription.created", paid.subscription);
    await stripeSends("invoice.paid", paid.invoice);
    expect(await planOf(c)).toBe("society");
    const sub = await subscriptionRow(c);
    expect(sub).toMatchObject({ status: "active", providerSubscriptionId: paid.subscription });
    expect(sub?.currentPeriodEnd?.getTime()).toBe(paid.periodEnd * 1000);
    const again = await pressPay(c.treasurerId);
    expect(again.ok, "a club already paying by card was handed a second payment page").toBe(false);
    expect(openPages(page.customer)).toEqual([]);
  });

  /** A club on Society for months, paid by bank debit, its row written as the webhook wrote it. */
  async function payingByDebit(who: string) {
    const c = await club(who);
    const stripe = clubAlreadyPaying(c.orgId, "society");
    await prisma.subscription.create({
      data: {
        organizationId: c.orgId,
        plan: "society",
        status: "active",
        provider: "stripe",
        providerCustomerId: stripe.customer,
        providerSubscriptionId: stripe.subscription,
        currentPeriodEnd: new Date(stripe.periodEnd * 1000),
      },
    });
    return { c, ...stripe };
  }

  it("HC7 (CONTROL): a paying club keeps its plan while next month's debit is clearing", async () => {
    const { c, subscription } = await payingByDebit("hc7");
    renewalDebitStarted(subscription);
    await stripeSends("customer.subscription.updated", subscription);
    await stripeSends("invoice.finalized", String(snapshot(subscription).latest_invoice));
    expect(await planOf(c), "a club that has paid lost its plan while a renewal debit was on its way").toBe("society");
    expect((await subscriptionRow(c))?.status).toBe("active");
  });

  it("HC8 (CONTROL): a paying club whose renewal debit bounces keeps its plan as past due, and nothing is archived (A4)", async () => {
    const { c, subscription } = await payingByDebit("hc8");
    renewalDebitStarted(subscription);
    debitFails(subscription);
    await stripeSends("invoice.payment_failed", String(snapshot(subscription).latest_invoice));
    await stripeSends("customer.subscription.updated", subscription);
    expect(await planOf(c), "past due is a reminder, not a lockout: the club that paid lost its plan").toBe("society");
    expect((await subscriptionRow(c))?.status).toBe("past_due");
    expect(await archivedAt(c)).toBeNull();
  });
});
