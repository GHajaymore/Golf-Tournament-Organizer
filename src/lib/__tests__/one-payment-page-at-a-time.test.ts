import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A CLUB HAS ONE PLAN PAYMENT PAGE OPEN AT A TIME (P3, 2026-12-12).
 *
 * The plan panel asked only its own stored row whether the club already pays, and that row is
 * written by a webhook, after the payment. So a secretary who pressed Birdie in one tab and Eagle
 * in another, or two admins who both pressed, held two live payment pages: paying both is two
 * subscriptions and two charges every month, and the app shows only one of them.
 *
 * Stripe is stood in for here by a small one that remembers: pages are open, complete or expired,
 * and a page that is not open cannot be expired, which is Stripe's own rule. Each case asks the
 * question that matters, how many pages could still take this club's card.
 */

type Page = { id: string; customer: string; created: number; url: string; status: "open" | "complete" | "expired" };
type Sub = { id: string; customer: string; status: string };

const stripe = vi.hoisted(() => ({
  pages: [] as Page[],
  subs: [] as Sub[],
  customers: [] as string[],
  clock: 1_000,
  expireRefuses: false,
  retrieveRefuses: false,
  /** Run once, when the open pages have been read and before any is closed. */
  asPagesAreListed: null as null | (() => void),
  /** Run once, the moment the next page is made: whatever somebody else does in that instant. */
  asPageIsMade: null as null | (() => void),
}));
const rows = vi.hoisted(() => new Map<string, { providerCustomerId: string | null }>());

vi.mock("stripe", () => ({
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
        create: async (s: { customer: string }) => {
          const id = `cs_zz${String(stripe.pages.length + 1).padStart(3, "0")}`;
          const page: Page = { id, customer: s.customer, created: stripe.clock, url: `https://pay.example.invalid/${id}`, status: "open" };
          stripe.pages.push(page);
          const also = stripe.asPageIsMade;
          stripe.asPageIsMade = null;
          also?.();
          return { ...page };
        },
        list: async (q: { customer: string; status: string }) => {
          const data = stripe.pages.filter((p) => p.customer === q.customer && p.status === q.status).map((p) => ({ ...p }));
          const then = stripe.asPagesAreListed;
          stripe.asPagesAreListed = null;
          then?.();
          return { data };
        },
        retrieve: async (id: string) => {
          const page = stripe.pages.find((p) => p.id === id);
          if (stripe.retrieveRefuses || !page) throw new Error("No answer");
          return { ...page };
        },
        expire: async (id: string) => {
          const page = stripe.pages.find((p) => p.id === id);
          if (stripe.expireRefuses || page?.status !== "open") throw new Error("This page is not open");
          page.status = "expired";
          return { ...page };
        },
      },
    };
    subscriptions = {
      list: async (q: { customer: string }) => ({ data: stripe.subs.filter((s) => s.customer === q.customer) }),
    };
  },
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    organization: { findUnique: async () => ({ name: "zz-one-page club", isDemo: false }) },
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
      // The write this fix replaced (the later customer over the earlier). Stood in so that, with the
      // fix taken out, these cases fail on what the club is left with, not on a missing call.
      upsert: async ({ where, update }: { where: { organizationId: string }; update: { providerCustomerId: string } }) => {
        rows.set(where.organizationId, { providerCustomerId: update.providerCustomerId });
        return { ...update };
      },
    },
  },
}));

import { ALREADY_SUBSCRIBED, PAYMENT_BEING_CONFIRMED } from "@/lib/domain/billing";
import { checkoutUrl } from "@/lib/services/billing";
import { parsePricingOverrides } from "@/lib/plans";
import { readSource } from "./source";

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

beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_zz";
  Object.assign(stripe, { pages: [], subs: [], customers: [], clock: 1_000, expireRefuses: false, retrieveRefuses: false, asPagesAreListed: null, asPageIsMade: null });
  rows.clear();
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
      stripe.pages.push({ id: "cs_zz900", customer: "cus_zz1", created: stripe.clock + 1, url: "https://pay.example.invalid/cs_zz900", status: "open" });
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

describe("a club that has just paid is not asked to pay again", () => {
  it("paid in the other tab, our own row not written yet: refused, and the new page is closed", async () => {
    await press();
    stripe.pages[0].status = "complete";
    stripe.subs.push({ id: "sub_zz1", customer: "cus_zz1", status: "active" });
    stripe.clock += 60;
    expect(await press()).toEqual({ error: PAYMENT_BEING_CONFIRMED });
    expect(open()).toEqual([]);
  });

  it("paid in the instant between the new page being made and the old one being closed", async () => {
    await press();
    stripe.clock += 60;
    stripe.asPageIsMade = () => {
      stripe.pages[0].status = "complete";
      stripe.subs.push({ id: "sub_zz1", customer: "cus_zz1", status: "active" });
    };
    expect(await press()).toEqual({ error: PAYMENT_BEING_CONFIRMED });
    expect(open()).toEqual([]);
  });

  // Stripe makes the subscription after the payment, so a paid page can have none to find yet.
  it.each([
    ["no subscription yet", null],
    ["one still incomplete", "incomplete"],
  ])("the old page is paid after the open pages were read, with %s: refused, and the new page is closed", async (_, status) => {
    await press();
    stripe.clock += 60;
    stripe.asPagesAreListed = () => {
      stripe.pages[0].status = "complete";
      if (status) stripe.subs.push({ id: "sub_zz1", customer: "cus_zz1", status });
    };
    expect(await press()).toEqual({ error: PAYMENT_BEING_CONFIRMED });
    expect(stripe.pages.map((p) => p.status)).toEqual(["complete", "expired"]);
  });

  it("the same, with a newer page opened by somebody else: theirs is the one closed", async () => {
    await press();
    stripe.clock += 60;
    stripe.asPageIsMade = () => {
      stripe.pages.push({ id: "cs_zz900", customer: "cus_zz1", created: stripe.clock + 1, url: "https://pay.example.invalid/cs_zz900", status: "open" });
    };
    stripe.asPagesAreListed = () => {
      stripe.pages[0].status = "complete";
    };
    expect(await press()).toEqual({ error: PAYMENT_BEING_CONFIRMED });
    expect(open()).toEqual([]);
  });

  it.each(["trialing", "past_due", "unpaid", "paused"])("a subscription that is %s still stands, so it is changed and not bought twice", async (status) => {
    rows.set("zz-org", { providerCustomerId: "cus_zz1" });
    stripe.subs.push({ id: "sub_zz1", customer: "cus_zz1", status });
    expect(await press()).toEqual({ error: PAYMENT_BEING_CONFIRMED });
  });

  it.each(["canceled", "incomplete_expired"])("CONTROL: one that is %s does not stop the club buying again", async (status) => {
    rows.set("zz-org", { providerCustomerId: "cus_zz1" });
    stripe.subs.push({ id: "sub_zz1", customer: "cus_zz1", status });
    expect(urlOf(await press())).not.toBeNull();
  });

  it("Manage billing is named only where it is on screen: by the check of the club's own row", () => {
    expect(PAYMENT_BEING_CONFIRMED).not.toMatch(/Manage billing/);
    expect(ALREADY_SUBSCRIBED).toMatch(/Manage billing/);
    expect(readSource("src/app/actions/billing.ts")).toContain("error: ALREADY_SUBSCRIBED");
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
