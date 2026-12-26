import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * EVERY READ OF A STRIPE SUBSCRIPTION ASKS FOR ITS LATEST INVOICE (F-DELAYED-PAY; code review of #1891, M1).
 *
 * A club paying by bank debit is `active` at Stripe while its first payment is still on its way, and
 * `past_due` when it bounces, exactly as a club that has paid before. Only the subscription's bills
 * tell the two apart, so a read without them cannot know whether the club has paid. Since 23 Dec such a
 * read fails CLOSED (`subscriptionWrite` leaves the row alone and the webhook logs it; Pay and Delete
 * club refuse), which is safe, but a club that HAS paid would then get no plan. This sweep is what
 * stops that happening: a reconcile, a list or a route written later that forgets `expand` is red here,
 * not silent in production.
 *
 * And the two readers hand on whether any bill was ever paid (`withEverPaid`, S1), and the client gives
 * up on a slow Stripe rather than hanging Club settings for the SDK's 80 seconds, asking once (the
 * SDK would otherwise retry a timed-out call twice more).
 */

const ROOT = "src";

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

/** Each `subscriptions.retrieve(` / `subscriptions.list(` call in some code, with its arguments. */
function subscriptionReads(code: string): string[] {
  const out: string[] = [];
  const opening = /\.subscriptions\s*\.\s*(?:retrieve|list)\s*\(/g;
  for (const m of code.matchAll(opening)) {
    const start = (m.index ?? 0) + m[0].length;
    let depth = 1;
    let end = start;
    for (; end < code.length && depth > 0; end += 1) {
      if (code[end] === "(") depth += 1;
      else if (code[end] === ")") depth -= 1;
    }
    out.push(code.slice(start, end - 1));
  }
  return out;
}

/** A read that asks Stripe for the latest invoice in its `expand` (as `latest_invoice` or under a list's `data.`). */
const asksForTheInvoice = (args: string) => /expand\s*:\s*\[[^\]]*["'](?:data\.)?latest_invoice(?:\.[\w.]+)?["']/.test(args);

describe("every read of a Stripe subscription asks for its latest invoice", () => {
  it("CONTROL: the sweep sees a read without the invoice, and passes one with it", () => {
    expect(subscriptionReads("await stripe.subscriptions.retrieve(id)")).toEqual(["id"]);
    expect(subscriptionReads("stripe.subscriptions.retrieve(id)").every(asksForTheInvoice)).toBe(false);
    expect(subscriptionReads('stripe.subscriptions.list({ customer, status: "all", limit: 100 })').every(asksForTheInvoice)).toBe(false);
    expect(subscriptionReads('stripe.subscriptions.retrieve(id, { expand: ["latest_invoice"] })').every(asksForTheInvoice)).toBe(true);
    expect(subscriptionReads('stripe.subscriptions.list({ customer, limit: 20, expand: ["data.latest_invoice.payments"] })').every(asksForTheInvoice)).toBe(true);
    expect(subscriptionReads('stripe.subscriptions.list({ customer, expand: ["data.default_payment_method"] })').every(asksForTheInvoice)).toBe(false);
  });

  it("in every file of the app", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const reads = sourceFiles(ROOT).flatMap((file) => subscriptionReads(readSource(file)).map((args) => ({ file, args })));
    // The sweep found the readers it exists for: the webhook's re-read and the Pay / panel / deletion list.
    expect(reads.length, "the sweep found no read of a Stripe subscription at all").toBeGreaterThanOrEqual(2);
    const blind = reads.filter((r) => !asksForTheInvoice(r.args)).map((r) => `${r.file}: subscriptions.(…)(${r.args.replace(/\s+/g, " ")})`);
    expect(blind, "a read of a Stripe subscription without `expand: [\"latest_invoice\"]` cannot tell a first payment still clearing from a paid plan: ask for it").toEqual([]);
  });

  it("the readers hand on whether any bill was ever paid, the webhook reads through them, and Stripe is given up on in seconds", () => {
    const billing = readSource("src/lib/services/billing.ts");
    for (const reader of ["subscriptionAsItIs", "paymentAtStripeOf"]) {
      const body = billing.slice(billing.indexOf(`function ${reader}(`));
      expect(body.indexOf("withEverPaid("), `${reader} does not ask whether any bill of the subscription was ever paid (S1)`).toBeGreaterThan(-1);
      expect(body.indexOf("withEverPaid("), `${reader} does not ask whether any bill was ever paid before it is done`).toBeLessThan(body.indexOf("\n}"));
    }
    expect(billing, "withEverPaid no longer asks Stripe for the subscription's paid bills").toMatch(/invoices\.list\(\{\s*subscription:[^}]*status:\s*"paid"/);
    expect(readSource("src/app/api/stripe/webhook/route.ts"), "the webhook re-reads the subscription some other way than subscriptionAsItIs").toMatch(/retrieveSubscription:\s*\(id\)\s*=>\s*subscriptionAsItIs\(stripe,\s*id\)/);
    const options = billing.match(/new Stripe\(key,\s*\{([^}]*)\}\s*\)/)?.[1] ?? "";
    expect(options, "the Stripe client has no timeout: a slow Stripe hangs Club settings and Pay for the SDK's 80 seconds").toMatch(/\btimeout:\s*STRIPE_TIMEOUT_MS\b/);
    expect(options, "the Stripe client retries a timed-out call (the SDK's default is twice more), so one slow call waits about three times STRIPE_TIMEOUT_MS: set maxNetworkRetries: 0").toMatch(/\bmaxNetworkRetries:\s*0\s*(?:,|$)/);
  });
});
