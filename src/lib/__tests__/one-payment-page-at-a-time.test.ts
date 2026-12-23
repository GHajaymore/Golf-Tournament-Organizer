import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * A CLUB HAS ONE PLAN PAYMENT PAGE OPEN AT A TIME (P3, 2026-12-12), AND THE PAGE CLOSING TELLS A
 * PAYMENT ALREADY AT STRIPE IN THE RULED WORDS (the combined billing change, 23 Dec).
 *
 * The plan panel asked only its own stored row whether the club already pays, and that row is
 * written by a webhook, after the payment. So a secretary who pressed Birdie in one tab and Eagle
 * in another, or two admins who both pressed, held two live payment pages: paying both is two
 * subscriptions and two charges every month, and the app shows only one of them.
 *
 * Once the new page exists, Stripe is asked: the newest open page stays and every older one is
 * closed, and then whether a payment already stands for the club, read the one way the rest of
 * billing reads it (`paymentAtStripeOf`), and told in the words the Golf Product Lead ruled
 * (`secondPayRefusal`): gone through, still clearing at the bank, or a first payment that failed.
 * EVERY WAY OUT THAT DOES NOT HAND THE PAGE OVER CLOSES IT: a payment held, a newer page, an older
 * page that will not close, Stripe not answering, and the club gone. A page left open there is a
 * page somebody can pay on that nobody is holding.
 *
 * Stripe is stood in for here by a small one that remembers: pages are open, complete or expired,
 * a page that is not open cannot be expired (Stripe's own rule), a completed page says whether its
 * money is in (`payment_status`: a card is `paid` on the page, a bank debit completes it `unpaid`),
 * and a subscription carries its club and plan in its metadata and its latest bill, expanded when
 * asked for, as Stripe sends it. Each case asks the question that matters: how many pages could
 * still take this club's card, and what was the club told.
 *
 * Rows J1 to J12 were written before the change was built (design-1891-1827-join, 23 Dec); the
 * reason each is red before the build is in the hand-back. No real key, account or club: invented
 * ids, `example.invalid` addresses.
 */

type Page = {
  id: string;
  customer: string;
  created: number;
  url: string;
  status: "open" | "complete" | "expired";
  /** Stripe's word on the money: `paid` once a card is through; a bank debit completes the page `unpaid`. */
  payment_status: "paid" | "unpaid";
  metadata: Record<string, string>;
  /** The subscription a completed page made, by id; null before Stripe has made one. */
  subscription: string | null;
};
type Bill = { id: string; status: "paid" | "open"; billing_reason: "subscription_create" | "subscription_cycle"; intent: string };
type Sub = {
  id: string;
  customer: string;
  status: string;
  metadata: Record<string, string>;
  latest_invoice: Bill | null;
  paidBills: number;
  /** False while Stripe's list of the customer's subscriptions does not hold it yet; read by its id it is there. */
  listed: boolean;
};

const stripe = vi.hoisted(() => ({
  pages: [] as Page[],
  subs: [] as Sub[],
  /** Each payment intent's status, by id. */
  intents: new Map<string, string>(),
  customers: [] as string[],
  clock: 1_000,
  expireRefuses: false,
  retrieveRefuses: false,
  /** Pages that will not close when asked (the call fails); each still reads open afterwards. */
  wontClose: new Set<string>(),
  /** Stripe does not answer a read of subscriptions. */
  subscriptionsDown: false,
  /** Stripe answers subscriptions with their latest bill as an id only, whatever was asked. */
  billsLeftOut: false,
  /** Run once, when the open pages have been read and before any is closed. */
  asPagesAreListed: null as null | (() => void),
  /** Run once, the moment the next page is made: whatever somebody else does in that instant. */
  asPageIsMade: null as null | (() => void),
}));
const rows = vi.hoisted(() => new Map<string, { providerCustomerId: string | null }>());
/** The club as the database holds it: `gone` once it has been deleted. */
const club = vi.hoisted(() => ({ gone: false }));

vi.mock("stripe", () => {
  /** A subscription's latest bill as Stripe sends it: expanded only when asked for, with its payments only when those are. */
  /** `under` is "data." for a list's items and "" for one subscription read by its id. */
  const billAsAsked = (sub: Sub, expand: readonly string[], under: "data." | "") => {
    const bill = sub.latest_invoice;
    if (!bill) return null;
    const asked = expand.some((p) => p === `${under}latest_invoice` || p.startsWith(`${under}latest_invoice.`));
    if (stripe.billsLeftOut || !asked) return bill.id;
    return {
      id: bill.id,
      object: "invoice",
      status: bill.status,
      billing_reason: bill.billing_reason,
      ...(expand.includes(`${under}latest_invoice.payments`)
        ? { payments: { object: "list", has_more: false, data: [{ is_default: true, payment: { type: "payment_intent", payment_intent: bill.intent } }] } }
        : {}),
    };
  };
  const copy = (p: Page): Page => ({ ...p, metadata: { ...p.metadata } });
  const asStripeHasIt = (s: Sub, expand: readonly string[], under: "data." | "") => ({
    id: s.id,
    object: "subscription",
    customer: s.customer,
    status: s.status,
    metadata: { ...s.metadata },
    latest_invoice: billAsAsked(s, expand, under),
  });
  return {
    default: class {
      customers = {
        create: async () => {
          const id = `cus_zz${stripe.customers.length + 1}`;
          stripe.customers.push(id);
          return { id };
        },
      };
      checkout = {
        sessions: {
          create: async (s: { customer: string; metadata?: Record<string, string> }) => {
            const id = `cs_zz${String(stripe.pages.length + 1).padStart(3, "0")}`;
            const page: Page = {
              id,
              customer: s.customer,
              created: stripe.clock,
              url: `https://pay.example.invalid/${id}`,
              status: "open",
              payment_status: "unpaid",
              metadata: { ...(s.metadata ?? {}) },
              subscription: null,
            };
            stripe.pages.push(page);
            const also = stripe.asPageIsMade;
            stripe.asPageIsMade = null;
            also?.();
            return copy(page);
          },
          // Newest first, as Stripe lists; `has_more` when there are more than one answer holds.
          list: async (q: { customer: string; status: string; limit?: number }) => {
            const all = stripe.pages
              .filter((p) => p.customer === q.customer && p.status === q.status)
              .sort((a, b) => b.created - a.created || (a.id < b.id ? 1 : -1))
              .map(copy);
            const limit = q.limit ?? 10;
            const then = stripe.asPagesAreListed;
            stripe.asPagesAreListed = null;
            then?.();
            return { object: "list", data: all.slice(0, limit), has_more: all.length > limit };
          },
          retrieve: async (id: string) => {
            const page = stripe.pages.find((p) => p.id === id);
            if (stripe.retrieveRefuses || !page) throw new Error("No answer");
            return copy(page);
          },
          expire: async (id: string) => {
            const page = stripe.pages.find((p) => p.id === id);
            if (stripe.expireRefuses || stripe.wontClose.has(id) || page?.status !== "open") throw new Error("This page is not open");
            page.status = "expired";
            return copy(page);
          },
        },
      };
      subscriptions = {
        // Stripe's default list leaves out cancelled ones; "all" is everything.
        list: async (q: { customer: string; status?: string; expand?: string[] }) => {
          if (stripe.subscriptionsDown) throw new Error("An error occurred with our connection to Stripe.");
          const data = stripe.subs
            .filter((s) => s.listed && s.customer === q.customer && (q.status === "all" ? true : q.status ? s.status === q.status : s.status !== "canceled"))
            .map((s) => asStripeHasIt(s, q.expand ?? [], "data."));
          return { object: "list", data, has_more: false };
        },
        retrieve: async (id: string, q?: { expand?: string[] }) => {
          if (stripe.subscriptionsDown) throw new Error("An error occurred with our connection to Stripe.");
          const sub = stripe.subs.find((s) => s.id === id);
          if (!sub) throw new Error(`No such subscription: '${id}'`);
          return asStripeHasIt(sub, q?.expand ?? [], "");
        },
      };
      invoices = {
        // Only "which bills of this subscription were paid" is answered: anything else is not guessed.
        list: async (q: { subscription: string; status?: string; limit?: number }) => {
          if (q.status !== "paid") throw new Error("The stand-in answers only the paid bills of a subscription.");
          const sub = stripe.subs.find((s) => s.id === q.subscription);
          const paid = Array.from({ length: sub?.paidBills ?? 0 }, (_, i) => ({ id: `in_zz_paid${i + 1}`, object: "invoice", status: "paid" }));
          const limit = q.limit ?? 10;
          return { object: "list", data: paid.slice(0, limit), has_more: paid.length > limit };
        },
      };
      paymentIntents = {
        retrieve: async (id: string) => {
          const status = stripe.intents.get(id);
          if (!status) throw new Error(`No such payment_intent: '${id}'`);
          return { id, object: "payment_intent", status };
        },
      };
    },
  };
});

vi.mock("@/lib/db", () => ({
  prisma: {
    organization: {
      findUnique: async ({ where }: { where: { id: string } }) => (club.gone ? null : { id: where.id, name: "zz-one-page club", isDemo: false }),
    },
    subscription: {
      findUnique: async ({ where }: { where: { organizationId: string } }) => {
        const row = rows.get(where.organizationId);
        return row ? { ...row } : null;
      },
      createMany: async ({ data }: { data: { organizationId: string } }) => {
        if (!rows.has(data.organizationId)) rows.set(data.organizationId, { providerCustomerId: null });
        return { count: 1 };
      },
      updateMany: async ({ where, data }: { where: { organizationId: string; providerCustomerId?: null }; data: { providerCustomerId: string } }) => {
        const row = rows.get(where.organizationId);
        if (!row || ("providerCustomerId" in where && row.providerCustomerId !== null)) return { count: 0 };
        row.providerCustomerId = data.providerCustomerId;
        return { count: 1 };
      },
      // The write #1827 replaced (the later customer over the earlier). Stood in so that, with that
      // fix taken out, these cases fail on what the club is left with, not on a missing call.
      upsert: async ({ where, update }: { where: { organizationId: string }; update: { providerCustomerId: string } }) => {
        rows.set(where.organizationId, { providerCustomerId: update.providerCustomerId });
        return { ...update };
      },
    },
  },
}));

import { ALREADY_SUBSCRIBED, PAYMENT_WORDS } from "@/lib/domain/billing";
import { STRIPE_DOWN, checkoutUrl } from "@/lib/services/billing";
import { parsePricingOverrides } from "@/lib/plans";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

const press = (organizationId = "zz-org", plan: "society" | "club" = "society") =>
  checkoutUrl({
    organizationId,
    plan,
    interval: "month",
    country: "US",
    overrides: parsePricingOverrides(undefined),
    email: null,
    origin: "https://zz.example.invalid",
  });
const open = (customer = "cus_zz1") => stripe.pages.filter((p) => p.customer === customer && p.status === "open").map((p) => p.url);
const urlOf = (r: Awaited<ReturnType<typeof press>>) => ("url" in r ? r.url : null);

/** A page somebody else opened for the club in that instant (another tab, another admin). */
const pageOpenedElsewhere = (id: string, created: number): Page => ({
  id,
  customer: "cus_zz1",
  created,
  url: `https://pay.example.invalid/${id}`,
  status: "open",
  payment_status: "unpaid",
  metadata: { organizationId: "zz-org", plan: "club" },
  subscription: null,
});

/**
 * Somebody pays on a page: a card is through there and then; a bank debit completes the page with the money still
 * to come. `made` is the subscription Stripe has made from it, when it has made one yet.
 */
function paidOn(page: Page, by: "card" | "bank-debit", made?: Sub): void {
  page.status = "complete";
  page.payment_status = by === "card" ? "paid" : "unpaid";
  page.subscription = made?.id ?? null;
}

let seq = 0;
/**
 * A subscription as Stripe holds it for the club's customer: its club and plan in its metadata, and its
 * latest bill with that bill's payment. `paidBills` is how many of its bills were ever paid.
 */
function subscription(args: {
  status: string;
  bill: "paid" | "open";
  reason?: "subscription_create" | "subscription_cycle";
  intent?: string;
  paidBills?: number;
  organizationId?: string;
  /** False: Stripe's list of the customer's subscriptions does not hold it yet. */
  listed?: boolean;
}): Sub {
  seq += 1;
  const intent = `pi_zz${seq}`;
  stripe.intents.set(intent, args.intent ?? (args.bill === "paid" ? "succeeded" : "processing"));
  const sub: Sub = {
    id: `sub_zz${seq}`,
    customer: "cus_zz1",
    status: args.status,
    metadata: { organizationId: args.organizationId ?? "zz-org", plan: "society" },
    latest_invoice: { id: `in_zz${seq}`, status: args.bill, billing_reason: args.reason ?? "subscription_create", intent },
    paidBills: args.paidBills ?? (args.bill === "paid" ? 1 : 0),
    listed: args.listed ?? true,
  };
  stripe.subs.push(sub);
  return sub;
}

beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_zz";
  Object.assign(stripe, {
    pages: [],
    subs: [],
    intents: new Map(),
    customers: [],
    clock: 1_000,
    expireRefuses: false,
    retrieveRefuses: false,
    wontClose: new Set(),
    subscriptionsDown: false,
    billsLeftOut: false,
    asPagesAreListed: null,
    asPageIsMade: null,
  });
  rows.clear();
  club.gone = false;
  seq = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  delete process.env.STRIPE_SECRET_KEY;
  vi.restoreAllMocks();
});

describe("one payment page for one club", () => {
  it("CONTROL: the first press opens a page that can be paid", async () => {
    const url = urlOf(await press());
    expect(url).toMatch(/^https:\/\/pay\.example\.invalid\//);
    expect(open()).toEqual([url]);
  });

  it("a second press closes the page the first one opened, whichever plan it was for", async () => {
    const first = urlOf(await press("zz-org", "society"));
    stripe.clock += 60;
    const second = urlOf(await press("zz-org", "club"));
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(open()).toEqual([second]);
  });

  it("leaves another club's page alone", async () => {
    await press("zz-org-a");
    stripe.clock += 60;
    await press("zz-org-b");
    expect(open("cus_zz1")).toHaveLength(1);
    expect(open("cus_zz2")).toHaveLength(1);
  });

  it("two presses in the same second leave one page, and it is one that was handed out", async () => {
    await press(); // the customer exists, so both presses below share it
    stripe.clock += 60;
    const urls = (await Promise.all([press(), press()])).map(urlOf).filter(Boolean);
    expect(open()).toHaveLength(1);
    expect(urls).toContain(open()[0]);
  });

  it("the press that loses to a newer page is told so, and is not handed a dead link", async () => {
    await press();
    stripe.clock += 60;
    stripe.asPageIsMade = () => {
      stripe.pages.push(pageOpenedElsewhere("cs_zz900", stripe.clock + 1));
    };
    const res = await press();
    expect(res).toEqual({ error: expect.stringMatching(/another payment page/i) });
    expect(open()).toEqual(["https://pay.example.invalid/cs_zz900"]);
  });

  it("when the older page cannot be closed, no second page is handed out", async () => {
    await press();
    stripe.clock += 60;
    stripe.expireRefuses = true;
    const res = await press();
    expect(res).toEqual({ error: expect.stringMatching(/Nothing was charged/) });
  });

  it("nor when it cannot be closed and Stripe will not say what became of it", async () => {
    await press();
    stripe.clock += 60;
    stripe.expireRefuses = true;
    stripe.retrieveRefuses = true;
    expect(await press()).toEqual({ error: expect.stringMatching(/Nothing was charged/) });
  });
});

describe("a club that has just paid is not asked to pay again, and is told so in the ruled words", () => {
  it("paid by card in the other tab, our own row not written yet: refused as a payment that has gone through, and the new page is closed", async () => {
    await press();
    paidOn(stripe.pages[0], "card");
    subscription({ status: "active", bill: "paid" });
    stripe.clock += 60;
    expect(await press()).toEqual({ error: PAYMENT_WORDS.goneThrough("society") });
    expect(open()).toEqual([]);
  });

  it("paid by card in the instant between the new page being made and the old one being closed", async () => {
    await press();
    stripe.clock += 60;
    stripe.asPageIsMade = () => {
      paidOn(stripe.pages[0], "card");
      subscription({ status: "active", bill: "paid" });
    };
    expect(await press()).toEqual({ error: PAYMENT_WORDS.goneThrough("society") });
    expect(open()).toEqual([]);
  });

  // Stripe makes the subscription after the payment, so a paid page can have none to find yet: the plan
  // is then named from the paid page's own metadata.
  it.each([
    ["no subscription yet", null],
    ["one still incomplete", "incomplete"],
  ])("the old page is paid by card after the open pages were read, with %s: refused as a payment that has gone through, and the new page is closed", async (_, status) => {
    await press();
    stripe.clock += 60;
    // At Stripe a completed page names the subscription it made, when it has made one.
    stripe.asPagesAreListed = () => {
      paidOn(stripe.pages[0], "card", status ? subscription({ status, bill: "open", intent: "succeeded" }) : undefined);
    };
    expect(await press()).toEqual({ error: PAYMENT_WORDS.goneThrough("society") });
    expect(stripe.pages.map((p) => p.status)).toEqual(["complete", "expired"]);
  });

  it("the same, with a newer page opened by somebody else: theirs is the one closed", async () => {
    await press();
    stripe.clock += 60;
    stripe.asPageIsMade = () => {
      stripe.pages.push(pageOpenedElsewhere("cs_zz900", stripe.clock + 1));
    };
    stripe.asPagesAreListed = () => {
      paidOn(stripe.pages[0], "card");
    };
    expect(await press()).toEqual({ error: PAYMENT_WORDS.goneThrough("society") });
    expect(open()).toEqual([]);
  });

  // Whole fixtures: the club and plan on the metadata, the latest bill expanded as Stripe sends it when asked.
  // `unpaid` is not here: a lapsed club Stripe still holds as unpaid is refused by its own row (J13).
  it.each<[string, () => Sub]>([
    ["trialing", () => subscription({ status: "trialing", bill: "paid" })],
    ["paused", () => subscription({ status: "paused", bill: "paid" })],
    ["past_due, having paid before", () => subscription({ status: "past_due", bill: "open", reason: "subscription_cycle", intent: "requires_payment_method", paidBills: 1 })],
  ])("a subscription that is %s still stands: refused as a payment that has gone through, and the page is closed", async (_, stands) => {
    rows.set("zz-org", { providerCustomerId: "cus_zz1" });
    stands();
    expect(await press()).toEqual({ error: PAYMENT_WORDS.goneThrough("society") });
    expect(open()).toEqual([]);
  });

  it.each<[string, () => Sub]>([
    ["canceled", () => subscription({ status: "canceled", bill: "paid" })],
    ["incomplete_expired", () => subscription({ status: "incomplete_expired", bill: "open", intent: "requires_payment_method" })],
  ])("CONTROL: one that is %s does not stop the club buying again", async (_, ended) => {
    rows.set("zz-org", { providerCustomerId: "cus_zz1" });
    ended();
    expect(urlOf(await press())).not.toBeNull();
  });

  it("Manage billing is named only where it is on screen: by the check of the club's own row", () => {
    expect(PAYMENT_WORDS.goneThrough("society")).not.toMatch(/Manage billing/);
    expect(PAYMENT_WORDS.stillClearing("society")).not.toMatch(/Manage billing/);
    expect(ALREADY_SUBSCRIBED).toMatch(/Manage billing/);
  });
});

describe("one club is one customer at Stripe", () => {
  it("two first presses at once end on one customer, so each can see the other's page", async () => {
    await Promise.all([press(), press()]);
    expect(stripe.customers.length, "the two presses did not overlap: this case proves nothing").toBe(2);
    // The first one written stays: a later write would leave a page on a customer nobody looks at.
    expect(rows.get("zz-org")?.providerCustomerId).toBe("cus_zz1");
    expect(new Set(stripe.pages.map((p) => p.customer))).toEqual(new Set(["cus_zz1"]));
    expect(stripe.pages.filter((p) => p.status === "open")).toHaveLength(1);
  });
});

describe("a payment landing at the seam, after the new page exists", () => {
  it("J1: the older page is completed by a bank debit after the open pages were read, no subscription to read yet: refused as still clearing, never as gone through, and the new page is closed", async () => {
    await press();
    stripe.clock += 60;
    stripe.asPagesAreListed = () => paidOn(stripe.pages[0], "bank-debit");
    const res = await press();
    expect(res, "a bank payment still on its way is told it has gone through").not.toEqual({ error: PAYMENT_WORDS.goneThrough("society") });
    expect(res, "the secretary is not told, in the ruled words, that the first payment is waiting to clear").toEqual({ error: PAYMENT_WORDS.stillClearing("society") });
    expect(stripe.pages.map((p) => p.status), "the page made for this press is left open").toEqual(["complete", "expired"]);
  });

  it.each([
    ["as the new page is made", "asPageIsMade"],
    ["after the open pages were read", "asPagesAreListed"],
  ] as const)("J2: the older page is paid by bank debit %s, Stripe holding the subscription incomplete with its first payment processing: refused as still clearing, and the new page is closed", async (_, when) => {
    await press();
    stripe.clock += 60;
    stripe[when] = () => {
      paidOn(stripe.pages[0], "bank-debit");
      subscription({ status: "incomplete", bill: "open", intent: "processing" });
    };
    const res = await press();
    expect(res, "a second payment page was handed out while the first bank payment is clearing: the club can pay twice").not.toHaveProperty("url");
    expect(res, "the secretary is not told, in the ruled words, that the first payment is waiting to clear").toEqual({ error: PAYMENT_WORDS.stillClearing("society") });
    expect(open(), "a payment page is left open after the refused press").toEqual([]);
  });

  it.each([
    ["J3", "past_due"],
    ["J4", "unpaid"],
  ] as const)("%s: in the same instant the first payment bounces, Stripe holding the subscription %s with no bill ever paid: refused as a first payment that failed, and the new page is closed", async (_, status) => {
    await press();
    stripe.clock += 60;
    stripe.asPagesAreListed = () => {
      paidOn(stripe.pages[0], "bank-debit");
      subscription({ status, bill: "open", intent: "requires_payment_method" });
    };
    const res = await press();
    expect(res, "the secretary is not told, in the ruled words, to pay the first bill in Manage billing rather than start a new one").toEqual({
      error: PAYMENT_WORDS.firstFailedRefusal("society"),
    });
    expect(open(), "a payment page is left open after the refused press").toEqual([]);
  });

  it("J5 (CONTROL): a declined card (the subscription incomplete, its first payment not processing) leaves the club free to try another: the second press is handed a page and the older one is closed", async () => {
    const first = urlOf(await press());
    subscription({ status: "incomplete", bill: "open", intent: "requires_payment_method" });
    stripe.clock += 60;
    const second = urlOf(await press());
    expect(second, "a club whose card was declined is refused a page to try another card").not.toBeNull();
    expect(second).not.toBe(first);
    expect(open()).toEqual([second]);
  });

  it("J8 (CONTROL): a subscription on the same Stripe customer whose metadata names another club refuses nothing", async () => {
    rows.set("zz-org", { providerCustomerId: "cus_zz1" });
    subscription({ status: "active", bill: "paid", organizationId: "zz-another-club" });
    const url = urlOf(await press());
    expect(url, "a club was refused its payment page over another club's subscription").not.toBeNull();
    expect(open()).toEqual([url]);
  });
});

/*
 * Amendment 1 (the paid-page window): a page already COMPLETE when the open pages are read is never among them,
 * and Stripe's list of subscriptions may not hold its subscription yet. The one answer reads the paid pages too.
 */
describe("a page already paid before the press, its subscription not in Stripe's list", () => {
  it("A3: the older page was completed by a bank debit and Stripe has made no subscription yet: refused as still clearing, never as gone through, and the new page is closed", async () => {
    await press();
    paidOn(stripe.pages[0], "bank-debit");
    stripe.clock += 60;
    const res = await press();
    expect(res, "a bank payment still on its way is told it has gone through").not.toEqual({ error: PAYMENT_WORDS.goneThrough("society") });
    expect(res, "a second page was handed out beside a page already paid by bank debit: the club can pay twice").toEqual({ error: PAYMENT_WORDS.stillClearing("society") });
    expect(open(), "a payment page is left open after the refused press").toEqual([]);
  });

  it("A4: the paid page names a subscription Stripe's list does not hold yet; read by its id it is active with its first bill paid: refused as a payment that has gone through", async () => {
    await press();
    paidOn(stripe.pages[0], "card", subscription({ status: "active", bill: "paid", listed: false }));
    stripe.clock += 60;
    expect(await press(), "a second page was handed out after the card went through: the club pays twice").toEqual({ error: PAYMENT_WORDS.goneThrough("society") });
    expect(open(), "a payment page is left open after the refused press").toEqual([]);
  });

  it("A4b: the paid page names a subscription Stripe's list does not hold yet, and read by its id it is still incomplete: paid by card, refused as gone through", async () => {
    await press();
    paidOn(stripe.pages[0], "card", subscription({ status: "incomplete", bill: "open", intent: "succeeded", listed: false }));
    stripe.clock += 60;
    expect(await press(), "a second page was handed out after the card went through, its subscription still incomplete: the club pays twice").toEqual({
      error: PAYMENT_WORDS.goneThrough("society"),
    });
    expect(open(), "a payment page is left open after the refused press").toEqual([]);
  });

  it("A4b: the same, paid by bank debit with the payment processing: refused as still clearing, never as gone through", async () => {
    await press();
    paidOn(stripe.pages[0], "bank-debit", subscription({ status: "incomplete", bill: "open", intent: "processing", listed: false }));
    stripe.clock += 60;
    const res = await press();
    expect(res, "a bank payment still on its way is told it has gone through").not.toEqual({ error: PAYMENT_WORDS.goneThrough("society") });
    expect(res, "a second page was handed out beside a bank payment still clearing: the club can pay twice").toEqual({ error: PAYMENT_WORDS.stillClearing("society") });
    expect(open(), "a payment page is left open after the refused press").toEqual([]);
  });

  it("A5 (CONTROL): a page paid long ago whose subscription has since been cancelled does not stop the club buying again", async () => {
    await press();
    paidOn(stripe.pages[0], "card", subscription({ status: "canceled", bill: "paid" }));
    stripe.clock += 60;
    const url = urlOf(await press());
    expect(url, "a club that paid, cancelled and buys again is refused by its old page").not.toBeNull();
    expect(open()).toEqual([url]);
  });

  it("A6 (CONTROL): a paid page whose metadata names another club refuses nothing", async () => {
    await press();
    stripe.pages[0].metadata = { organizationId: "zz-another-club", plan: "society" };
    paidOn(stripe.pages[0], "card");
    stripe.clock += 60;
    const url = urlOf(await press());
    expect(url, "a club was refused its payment page over another club's paid page").not.toBeNull();
    expect(open()).toEqual([url]);
  });
});

describe("every way out that hands nothing over closes the page just made", () => {
  it("J6: after the page is made, Stripe's subscriptions come back without their bills: nothing is handed out, and the page just made is closed", async () => {
    rows.set("zz-org", { providerCustomerId: "cus_zz1" });
    stripe.asPageIsMade = () => {
      subscription({ status: "active", bill: "paid" });
      stripe.billsLeftOut = true;
    };
    expect(await press(), "a page was handed out though Stripe's answer could not say whether the club has paid").toEqual({ error: STRIPE_DOWN });
    expect(stripe.pages.map((p) => p.status), "the page made for this press is left open, and nobody holds it").toEqual(["expired"]);
  });

  it("J7: after the page is made, Stripe cannot be asked for subscriptions: nothing is handed out, and the page just made is closed", async () => {
    rows.set("zz-org", { providerCustomerId: "cus_zz1" });
    stripe.asPageIsMade = () => {
      stripe.subscriptionsDown = true;
    };
    expect(await press(), "a page was handed out though Stripe could not say whether a payment already stands").toEqual({ error: STRIPE_DOWN });
    expect(stripe.pages.map((p) => p.status), "the page made for this press is left open, and nobody holds it").toEqual(["expired"]);
  });

  it("J7b: an older page will not close and still reads open: nothing is handed out, and the page just made is closed", async () => {
    await press();
    stripe.clock += 60;
    stripe.wontClose.add(stripe.pages[0].id);
    const res = await press();
    expect(stripe.pages.length, "the fixture: the press made one page beside the one that will not close").toBe(2);
    expect(stripe.pages[1].status, "the page made for this press is left open beside the one that would not close, and nobody holds it").toBe("expired");
    expect(res, "a page was handed out beside an older one still open").toEqual({ error: STRIPE_DOWN });
    expect(stripe.pages[0].status, "the fixture: the older page still reads open").toBe("open");
  });

  it("J9: more open pages than one answer from Stripe holds: nothing is handed out, and the page just made is closed", async () => {
    rows.set("zz-org", { providerCustomerId: "cus_zz1" });
    for (let i = 1; i <= 100; i += 1) stripe.pages.push(pageOpenedElsewhere(`cs_zzold${String(i).padStart(3, "0")}`, stripe.clock));
    stripe.clock += 60;
    const res = await press();
    expect(stripe.pages.length, "the fixture: the press made one page beside the hundred").toBe(101);
    expect(res, "a page was handed out though Stripe's answer did not hold every open page").toEqual({ error: STRIPE_DOWN });
    expect(stripe.pages[100].status, "the page made for this press is left open, and nobody holds it").toBe("expired");
  });

  it("J10: the club is deleted while its page is being made: the page is closed, and no address is handed out", async () => {
    stripe.asPageIsMade = () => {
      club.gone = true;
    };
    const res = await press();
    expect(urlOf(res), "a payment page was handed out for a club that is gone").toBeNull();
    expect(res).toHaveProperty("error");
    expect(stripe.pages.map((p) => p.status), "the page made for a club that is gone is left open").toEqual(["expired"]);
  });
});

/** Every source file of the app (tests left out), its path written with forward slashes. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "__tests__" && name !== "node_modules") sourceFiles(path, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(path.split("\\").join("/"));
    }
  }
  return out;
}

/** The body of a top-level function in some code, from its `function name(` to its closing brace. */
function bodyOf(code: string, name: string): string {
  const from = code.indexOf(`function ${name}(`);
  if (from < 0) return "";
  const rest = code.slice(from);
  const end = rest.indexOf("\n}");
  return end < 0 ? rest : rest.slice(0, end + 2);
}

const SUBSCRIPTION_LIST = /\.subscriptions\s*\.\s*list\s*\(/g;

describe("one answer to 'does a payment already stand at Stripe'", () => {
  it("J11: the billing service reads Stripe's subscriptions in one place, the page closing asks that place and says the ruled words, and the sentence it used to say is gone", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const billing = readSource("src/lib/services/billing.ts");
    // CONTROL: the readers find what is there today, so a red below is the code, not the reader.
    expect(bodyOf("async function f() {\n  return 1;\n}\nfunction g() {}", "f")).toBe("function f() {\n  return 1;\n}");
    expect(bodyOf(billing, "paymentAtStripeOf"), "the CONTROL: services/billing.ts has no paymentAtStripeOf to read").not.toBe("");
    expect([...billing.matchAll(SUBSCRIPTION_LIST)].length, "services/billing.ts reads Stripe's subscriptions in more than one place: a second reading of 'already paying' beside paymentAtStripeOf").toBe(1);
    expect(bodyOf(billing, "paymentAtStripeOf"), "the one read of Stripe's subscriptions is not in paymentAtStripeOf").toMatch(/\.subscriptions\s*\.\s*list\s*\(/);
    const seam = bodyOf(billing, "whyNotThisPage");
    expect(seam, "services/billing.ts has no whyNotThisPage: the page closing is not there").not.toBe("");
    expect(seam, "the page closing does not ask paymentAtStripeOf whether a payment already stands").toMatch(/\bpaymentAtStripeOf\(/);
    expect(seam, "the page closing does not tell a payment already at Stripe in the ruled words").toMatch(/\bsecondPayRefusal\(/);
    const files = sourceFiles("src");
    const mentions = (needle: string) => files.filter((f) => readSource(f).includes(needle));
    // CONTROL: the sweep reads the app's own code, where the ruled constant lives.
    expect(mentions("ALREADY_SUBSCRIBED"), "the CONTROL: the sweep does not see the billing domain").toContain("src/lib/domain/billing.ts");
    const oldConstant = ["PAYMENT", "BEING", "CONFIRMED"].join("_");
    expect(mentions(oldConstant), "the sentence the ruling replaced is still in the app").toEqual([]);
    expect(mentions("reload this page in a minute"), "the sentence the ruling replaced is still in the app").toEqual([]);
  });

  it("J12: outside tests, only Pay's own action asks for a payment page, so the club's own row is always asked first", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const callers = sourceFiles("src").filter((f) => /\bcheckoutUrl\s*\(/.test(readSource(f).replace(/function\s+checkoutUrl\s*\(/g, "")));
    expect(callers, "the CONTROL: the sweep does not see Pay's own call").toContain("src/app/actions/billing.ts");
    expect(callers, "a payment page is asked for from somewhere other than Pay's action, past the check of the club's own row").toEqual(["src/app/actions/billing.ts"]);
  });
});
