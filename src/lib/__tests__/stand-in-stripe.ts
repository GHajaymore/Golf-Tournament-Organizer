/**
 * A STAND-IN STRIPE, IN TEST MODE, THAT ANSWERS EVERY QUESTION FROM ONE WORLD.
 *
 * Written for F-DELAYED-PAY (a club paying for its plan by a method that settles days later). The
 * real `services/billing.ts` and the real webhook route are run against it; nothing here talks to
 * Stripe, holds a key, or touches an account. Every object is a TEST-MODE shape (`livemode: false`,
 * `_test_` ids) as the API version the SDK pins (2025-08-27, "basil") returns it: an invoice names
 * its subscription under `parent.subscription_details`, and its payments are `invoice_payment`
 * objects, included only when `payments` is expanded.
 *
 * WHY ONE WORLD and not a canned answer per call: the cure is not written yet, and it may ask Stripe
 * about the payment in any of several ways (the subscription with its latest invoice expanded, the
 * invoice, its payments, the payment intent, the checkout page's `payment_status`). Each of those
 * must give the same answer about the same payment, or a test passes on one reading and fails on
 * another. A question this file cannot answer is NOT guessed: it is recorded in `misses` and throws
 * a message naming what to add, so a red caused by the stand-in never reads as the app's fault.
 *
 * The journeys are Stripe's own documented ones (billing/subscriptions/overview, "Payment methods
 * with delayed payment confirmation"): with a bank debit "a subscription can move directly to
 * `active` after creation and bypass `incomplete`", the payment intent "might be `processing` for
 * an `active` subscription until the payment succeeds", and "if the payment fails later, the invoice
 * remains `open` and the subscription becomes `past_due`". A subscription "can also be `incomplete`
 * if there's a pending payment and the Payment Intent status is `processing`". Stripe's SEPA test
 * accounts settle or fail after a few minutes; here they settle or fail when the test says so.
 */

export type StripeRow = { id: string; object: string; [field: string]: unknown };

const objects = new Map<string, StripeRow>();
/** Every question the app asked that this stand-in has no answer for. A test asserts it is empty. */
export const misses: string[] = [];
/** Every call the app made, by name (`checkout.sessions.expire`), in order: so a case can say Stripe was not asked at all. */
export const calls: string[] = [];
/** Pages Stripe will not close when asked (the call fails as a lost connection does); each is still open afterwards. */
export const wontClose = new Set<string>();
/** Run once, when the app asks Stripe to close this page and before Stripe looks at it: what somebody does in that instant. */
export const asPageIsClosed = new Map<string, () => void>();
/** Run once, just before the app's next read of the OPEN payment pages is answered: what somebody does in that instant. */
let beforeOpenPageList: (() => void) | null = null;
export function beforeNextOpenPageList(then: (() => void) | null): void {
  beforeOpenPageList = then;
}

let seq = 0;
/** Stripe's clock, in Unix seconds: it only moves forward, one second per thing that happens. */
let clock = Math.floor(Date.now() / 1000);
const DAY_S = 24 * 3600;

export const idFor = (prefix: string) => `${prefix}_test_zz${(seq += 1).toString(36)}`;
export const tick = () => (clock += 1);
export const stripeNow = () => clock;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function stripeError(message: string, code: string): Error {
  return Object.assign(new Error(message), { type: "StripeInvalidRequestError", code, statusCode: 400 });
}

export function put(row: StripeRow): StripeRow {
  objects.set(row.id, structuredClone(row));
  return structuredClone(row);
}

/** The live object, for the test to change as Stripe would. */
export function row(id: string): StripeRow {
  const found = objects.get(id);
  if (!found) throw stripeError(`No such object: '${id}'`, "resource_missing");
  return found;
}

export function change(id: string, fields: Record<string, unknown>): void {
  Object.assign(row(id), fields);
}

/** The object as an event carries it: a copy taken NOW, never expanded. */
export function snapshot(id: string): StripeRow {
  return structuredClone(row(id));
}

export function rows(object: string, where: (r: StripeRow) => boolean = () => true): StripeRow[] {
  return [...objects.values()]
    .filter((r) => r.object === object && where(r))
    .sort((a, b) => Number(b.created ?? 0) - Number(a.created ?? 0) || (a.id < b.id ? 1 : -1));
}

const listOf = (data: StripeRow[]) => ({ object: "list", data, has_more: false, url: "/v1/stand-in" });

function expandPath(o: Record<string, unknown>, path: string[]): void {
  const [head, ...rest] = path;
  if (!head) return;
  if (head === "data" && Array.isArray(o.data)) {
    for (const item of o.data) if (isRecord(item)) expandPath(item, rest);
    return;
  }
  let v = o[head];
  // An invoice's payments are an includable list: there only when asked for.
  if (v === undefined && head === "payments" && o.object === "invoice") {
    v = listOf(rows("invoice_payment", (p) => p.invoice === o.id).map((p) => structuredClone(p)));
  }
  if (typeof v === "string" && objects.has(v)) v = structuredClone(objects.get(v));
  o[head] = v;
  if (rest.length && isRecord(v)) expandPath(v, rest);
}

function expanded(r: StripeRow, paths: readonly string[] = []): StripeRow {
  const out = structuredClone(r);
  for (const p of paths) expandPath(out, p.split("."));
  return out;
}

interface Asked {
  expand?: string[];
  [field: string]: unknown;
}

/** A list call's answer: awaitable for its first page, and pageable as the SDK's lists are. */
function listing(found: StripeRow[], asked: Asked | undefined) {
  const paths = (asked?.expand ?? []).map((p) => p.replace(/^data\./, ""));
  const data = found.slice(0, Number(asked?.limit ?? 100)).map((r) => expanded(r, paths));
  return Object.assign(Promise.resolve(listOf(data)), {
    autoPagingToArray: async () => data,
    autoPagingEach: async (fn: (item: StripeRow) => unknown) => {
      for (const item of data) if ((await fn(item)) === false) return;
    },
    [Symbol.asyncIterator]: async function* () {
      yield* data;
    },
  });
}

const retrieve = (object: string) => async (id: string, asked?: Asked) => {
  const r = row(id);
  if (r.object !== object) throw stripeError(`No such ${object}: '${id}'`, "resource_missing");
  return expanded(r, asked?.expand);
};

/** A resource whose unknown members are recorded and refused in words, never answered with a guess. */
function resource<T extends object>(name: string, impl: T): T {
  return new Proxy(impl, {
    get(target, key, receiver) {
      if (typeof key === "symbol" || key === "then" || key === "constructor") return Reflect.get(target, key, receiver);
      if (key in target) {
        const member: unknown = Reflect.get(target, key, receiver);
        if (typeof member === "function") calls.push(`${name}.${key}`);
        return member;
      }
      misses.push(`${name}.${key}`);
      return () => {
        throw new Error(`The stand-in Stripe has no ${name}.${key}: add it to stand-in-stripe.ts, answering from the same world.`);
      };
    },
  });
}

interface PageAsked {
  mode?: string;
  customer?: string;
  client_reference_id?: string;
  metadata?: Record<string, string>;
  subscription_data?: { metadata?: Record<string, string> };
  line_items?: { quantity?: number; price_data?: { currency?: string; unit_amount?: number; recurring?: { interval?: string } } }[];
  success_url?: string;
  cancel_url?: string;
  /** Which ways to pay the page offers. Left out, Stripe's dashboard decides (not seen here). */
  payment_method_types?: string[];
  payment_method_configuration?: string;
}

/** What the app asked for each payment page, by the page's id: the ask itself, not Stripe's answer. */
export const pagesAsked = new Map<string, PageAsked>();

export const WEBHOOK_SIGNATURE = "t=1,v1=zz-stand-in-signed";

export class StandInStripe {
  customers = resource("customers", {
    create: async (asked?: { name?: string; email?: string; metadata?: Record<string, string> }) =>
      put({ id: idFor("cus"), object: "customer", livemode: false, created: tick(), name: asked?.name ?? null, email: asked?.email ?? null, metadata: asked?.metadata ?? {} }),
    retrieve: retrieve("customer"),
  });

  checkout = resource("checkout", {
    sessions: resource("checkout.sessions", {
      create: async (asked: PageAsked) => {
        const line = asked.line_items?.[0];
        const id = idFor("cs");
        pagesAsked.set(id, structuredClone(asked));
        return put({
          id,
          object: "checkout.session",
          livemode: false,
          created: tick(),
          expires_at: stripeNow() + DAY_S,
          mode: asked.mode ?? "subscription",
          status: "open",
          payment_status: "unpaid",
          customer: asked.customer ?? null,
          client_reference_id: asked.client_reference_id ?? null,
          metadata: asked.metadata ?? {},
          subscription_data: { metadata: asked.subscription_data?.metadata ?? {} },
          currency: line?.price_data?.currency ?? "eur",
          amount_total: (line?.price_data?.unit_amount ?? 0) * (line?.quantity ?? 1),
          interval: line?.price_data?.recurring?.interval ?? "month",
          subscription: null,
          invoice: null,
          payment_intent: null,
          url: `https://checkout.example.invalid/c/pay/${id}`,
          success_url: asked.success_url ?? null,
          cancel_url: asked.cancel_url ?? null,
        });
      },
      retrieve: retrieve("checkout.session"),
      list: (asked?: Asked) => {
        if (asked?.status === "open") {
          // Whatever happens now happens before Stripe answers which pages are open.
          const meanwhile = beforeOpenPageList;
          beforeOpenPageList = null;
          meanwhile?.();
        }
        return listing(
          rows(
            "checkout.session",
            (s) =>
              (!asked?.customer || s.customer === asked.customer) &&
              (!asked?.status || s.status === asked.status) &&
              (!asked?.subscription || s.subscription === asked.subscription),
          ),
          asked,
        );
      },
      expire: async (id: string) => {
        const meanwhile = asPageIsClosed.get(id);
        asPageIsClosed.delete(id);
        meanwhile?.();
        if (wontClose.has(id)) throw Object.assign(new Error("An error occurred with our connection to Stripe."), { type: "StripeConnectionError" });
        const page = row(id);
        if (page.status !== "open") throw stripeError(`Only an open Checkout Session can be expired; this one is ${String(page.status)}.`, "checkout_session_not_open");
        change(id, { status: "expired" });
        return snapshot(id);
      },
    }),
  });

  subscriptions = resource("subscriptions", {
    retrieve: retrieve("subscription"),
    list: (asked?: Asked) =>
      listing(
        rows(
          "subscription",
          (s) =>
            (!asked?.customer || s.customer === asked.customer) &&
            // Stripe's default list leaves out cancelled ones; "all" is everything.
            (asked?.status === "all" ? true : asked?.status ? s.status === asked.status : s.status !== "canceled"),
        ),
        asked,
      ),
  });

  invoices = resource("invoices", {
    retrieve: retrieve("invoice"),
    list: (asked?: Asked) =>
      listing(
        rows(
          "invoice",
          (i) =>
            (!asked?.customer || i.customer === asked.customer) &&
            (!asked?.status || i.status === asked.status) &&
            (!asked?.subscription || subscriptionOfInvoice(i) === asked.subscription),
        ),
        asked,
      ),
  });

  invoicePayments = resource("invoicePayments", {
    retrieve: retrieve("invoice_payment"),
    list: (asked?: Asked) => listing(rows("invoice_payment", (p) => !asked?.invoice || p.invoice === asked.invoice), asked),
  });

  paymentIntents = resource("paymentIntents", {
    retrieve: retrieve("payment_intent"),
    list: (asked?: Asked) => listing(rows("payment_intent", (p) => !asked?.customer || p.customer === asked.customer), asked),
  });

  paymentMethods = resource("paymentMethods", { retrieve: retrieve("payment_method") });

  webhooks = resource("webhooks", {
    // The signature itself is the webhook test's (`stripe-webhook.test.ts`); here it only has to be the stand-in's.
    constructEvent: (body: string, signature: string) => {
      if (signature !== WEBHOOK_SIGNATURE) throw new Error("No signatures found matching the expected signature for payload.");
      return JSON.parse(body) as unknown;
    },
  });

  constructor(_key?: string) {
    return resource("stripe", this);
  }
}

function subscriptionOfInvoice(i: StripeRow): unknown {
  const parent = i.parent as { subscription_details?: { subscription?: unknown } } | undefined;
  return parent?.subscription_details?.subscription;
}

/** The latest invoice of a subscription, its default payment, and that payment's intent. */
function latestOf(subscriptionId: string) {
  const sub = row(subscriptionId);
  const invoice = row(String(sub.latest_invoice));
  const payment = rows("invoice_payment", (p) => p.invoice === invoice.id && p.is_default === true)[0];
  const intent = row(String((payment.payment as { payment_intent: string }).payment_intent));
  return { sub, invoice, payment, intent };
}

export type PaidBy = "card" | "bank-debit";

function paymentMethod(customer: unknown, by: PaidBy): StripeRow {
  return put({
    id: idFor("pm"),
    object: "payment_method",
    livemode: false,
    created: tick(),
    customer,
    type: by === "card" ? "card" : "sepa_debit",
    ...(by === "card" ? { card: { brand: "visa", last4: "4242" } } : { sepa_debit: { country: "AT", last4: "3204" } }),
  });
}

/** One invoice of a subscription with its payment: paid already (a card), or still on its way (a bank debit). */
function invoiceFor(args: {
  subscription: string;
  customer: unknown;
  metadata: unknown;
  amount: number;
  currency: unknown;
  method: StripeRow;
  billingReason: "subscription_create" | "subscription_cycle";
  settled: boolean;
}): { invoice: string; intent: string } {
  const at = tick();
  const intent = put({
    id: idFor("pi"),
    object: "payment_intent",
    livemode: false,
    created: at,
    customer: args.customer,
    amount: args.amount,
    amount_received: args.settled ? args.amount : 0,
    currency: args.currency,
    payment_method: args.method.id,
    payment_method_types: [args.method.type],
    status: args.settled ? "succeeded" : "processing",
    last_payment_error: null,
  });
  const invoice = put({
    id: idFor("in"),
    object: "invoice",
    livemode: false,
    created: at,
    customer: args.customer,
    currency: args.currency,
    collection_method: "charge_automatically",
    billing_reason: args.billingReason,
    status: args.settled ? "paid" : "open",
    amount_due: args.amount,
    amount_paid: args.settled ? args.amount : 0,
    amount_remaining: args.settled ? 0 : args.amount,
    attempted: true,
    attempt_count: 1,
    parent: { type: "subscription_details", subscription_details: { subscription: args.subscription, metadata: args.metadata } },
    status_transitions: { finalized_at: at, paid_at: args.settled ? at : null },
  });
  put({
    id: idFor("inpay"),
    object: "invoice_payment",
    livemode: false,
    created: at,
    invoice: invoice.id,
    is_default: true,
    status: args.settled ? "paid" : "open",
    amount_requested: args.amount,
    amount_paid: args.settled ? args.amount : null,
    currency: args.currency,
    payment: { type: "payment_intent", payment_intent: intent.id },
  });
  return { invoice: invoice.id, intent: intent.id };
}

/**
 * Somebody pays on an open Checkout page. A card is settled there and then. A bank debit is not:
 * the page completes with `payment_status: "unpaid"`, the first payment is `processing`, and the
 * subscription is made `active` (Stripe's usual way for a delayed method) or `incomplete`.
 */
export function payOnPage(
  pageId: string,
  by: PaidBy,
  subscriptionWhileWaiting: "active" | "incomplete" = "active",
): { subscription: string; invoice: string; paymentIntent: string; periodEnd: number } {
  const page = row(pageId);
  if (page.status !== "open") throw new Error(`Nobody can pay on ${pageId}: it is ${String(page.status)}.`);
  const settled = by === "card";
  const method = paymentMethod(page.customer, by);
  const subscription = idFor("sub");
  const metadata = (page.subscription_data as { metadata?: Record<string, string> }).metadata ?? {};
  const amount = Number(page.amount_total);
  const { invoice, intent } = invoiceFor({ subscription, customer: page.customer, metadata, amount, currency: page.currency, method, billingReason: "subscription_create", settled });
  const at = stripeNow();
  const periodEnd = at + (page.interval === "year" ? 365 : 30) * DAY_S;
  put({
    id: subscription,
    object: "subscription",
    livemode: false,
    created: at,
    start_date: at,
    customer: page.customer,
    metadata,
    status: settled ? "active" : subscriptionWhileWaiting,
    collection_method: "charge_automatically",
    default_payment_method: method.id,
    latest_invoice: invoice,
    ended_at: null,
    canceled_at: null,
    cancellation_details: null,
    items: {
      object: "list",
      data: [{ id: idFor("si"), object: "subscription_item", current_period_start: at, current_period_end: periodEnd, price: { currency: page.currency, unit_amount: amount, recurring: { interval: page.interval } } }],
    },
  });
  change(pageId, { status: "complete", payment_status: settled ? "paid" : "unpaid", subscription, invoice });
  return { subscription, invoice, paymentIntent: intent, periodEnd };
}

/** The bank debit arrives: the payment succeeds, the invoice is paid, the page is paid, the subscription stands. */
export function debitClears(subscriptionId: string): void {
  const { sub, invoice, payment, intent } = latestOf(subscriptionId);
  const at = tick();
  change(intent.id, { status: "succeeded", amount_received: intent.amount });
  change(invoice.id, { status: "paid", amount_paid: invoice.amount_due, amount_remaining: 0, status_transitions: { finalized_at: (invoice.status_transitions as { finalized_at: number }).finalized_at, paid_at: at } });
  change(payment.id, { status: "paid", amount_paid: payment.amount_requested });
  for (const page of rows("checkout.session", (s) => s.subscription === sub.id)) change(page.id, { payment_status: "paid" });
  change(sub.id, { status: "active" });
}

/** The bank debit bounces: the payment wants another method, the invoice stays open, the subscription is past due. */
export function debitFails(subscriptionId: string): void {
  const { sub, intent } = latestOf(subscriptionId);
  tick();
  change(intent.id, { status: "requires_payment_method", last_payment_error: { code: "insufficient_funds", message: "The account has insufficient funds to cover this payment." } });
  change(sub.id, { status: "past_due" });
}

/** Stripe's retries are over and the failed-payment setting cancels the subscription. */
export function stripeCancels(subscriptionId: string): number {
  const at = tick();
  change(subscriptionId, { status: "canceled", ended_at: at, canceled_at: at, cancellation_details: { reason: "payment_failed" } });
  return at;
}

/**
 * Stripe's retries are over and the failed-payment setting leaves the subscription `unpaid`: it still
 * exists at Stripe, its invoice still open, and nothing ends it.
 */
export function stripeLeavesUnpaid(subscriptionId: string): void {
  tick();
  change(subscriptionId, { status: "unpaid" });
}

/** A club that paid its first invoice (by bank debit, long settled) and is on its plan today. */
export function clubAlreadyPaying(organizationId: string, plan: string): { customer: string; subscription: string; periodEnd: number } {
  const customer = put({ id: idFor("cus"), object: "customer", livemode: false, created: tick(), metadata: { organizationId } }).id;
  const method = paymentMethod(customer, "bank-debit");
  const subscription = idFor("sub");
  const metadata = { organizationId, plan };
  const { invoice } = invoiceFor({ subscription, customer, metadata, amount: 3000, currency: "eur", method, billingReason: "subscription_create", settled: true });
  const at = stripeNow();
  const periodEnd = at + 30 * DAY_S;
  put({
    id: subscription,
    object: "subscription",
    livemode: false,
    created: at,
    start_date: at,
    customer,
    metadata,
    status: "active",
    collection_method: "charge_automatically",
    default_payment_method: method.id,
    latest_invoice: invoice,
    ended_at: null,
    canceled_at: null,
    cancellation_details: null,
    items: { object: "list", data: [{ id: idFor("si"), object: "subscription_item", current_period_start: at, current_period_end: periodEnd, price: { currency: "eur", unit_amount: 3000, recurring: { interval: "month" } } }] },
  });
  return { customer, subscription, periodEnd };
}

/** The next month's debit is taken: a new invoice, its payment `processing`, the subscription still `active`. */
export function renewalDebitStarted(subscriptionId: string): void {
  const sub = row(subscriptionId);
  const method = row(String(sub.default_payment_method));
  const items = sub.items as { data: { current_period_start: number; current_period_end: number }[] };
  const start = items.data[0].current_period_end;
  const { invoice } = invoiceFor({ subscription: sub.id, customer: sub.customer, metadata: sub.metadata, amount: 3000, currency: "eur", method, billingReason: "subscription_cycle", settled: false });
  items.data[0] = { ...items.data[0], current_period_start: start, current_period_end: start + 30 * DAY_S };
  change(sub.id, { latest_invoice: invoice });
}

/**
 * The club pays ONE open bill in Manage billing (Stripe's customer portal), by card: that invoice, its
 * payment and its intent are paid there and then. The subscription's status is left as Stripe leaves it:
 * it follows the LATEST invoice, so a renewal still open keeps it `past_due`.
 */
export function billPaidInManageBilling(invoiceId: string): void {
  const invoice = row(invoiceId);
  if (invoice.object !== "invoice" || invoice.status !== "open") throw new Error(`Nobody can pay ${invoiceId} in Manage billing: it is ${String(invoice.status)}.`);
  const payment = rows("invoice_payment", (p) => p.invoice === invoiceId && p.is_default === true)[0];
  const intent = row(String((payment.payment as { payment_intent: string }).payment_intent));
  const at = tick();
  change(intent.id, { status: "succeeded", amount_received: intent.amount, last_payment_error: null });
  change(invoiceId, { status: "paid", amount_paid: invoice.amount_due, amount_remaining: 0, status_transitions: { finalized_at: (invoice.status_transitions as { finalized_at: number }).finalized_at, paid_at: at } });
  change(payment.id, { status: "paid", amount_paid: payment.amount_requested });
}

/** Forget the world between test files. */
export function resetWorld(): void {
  objects.clear();
  pagesAsked.clear();
  misses.length = 0;
  calls.length = 0;
  wontClose.clear();
  asPageIsClosed.clear();
  beforeOpenPageList = null;
}
