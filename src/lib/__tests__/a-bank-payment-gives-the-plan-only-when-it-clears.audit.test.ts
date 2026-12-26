import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * HARD CASES, WRITTEN BEFORE THE CURE: F-DELAYED-PAY, "delayed card payments are checked before any
 * club pays" (QA gate of 18 Dec on #1827, conditions (b) and (c); done means: "In test mode, a
 * payment that clears days later gives the club its plan only when it clears. Until then a second
 * payment page is refused and says the first is still waiting."), brought into line with the Golf
 * Product Lead's ruling of 22 Dec (the words, cards only, no lapse for a first payment that never
 * cleared, and a bounced first payment paid in Manage billing).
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
 * dashboard's setting; the ruling is that the app itself asks for cards only.
 *
 * Each case walks it as it happens: the secretary presses Pay through the real action, pays on the
 * (stand-in) page, Stripe sends its events to the real webhook route, the real service writes the
 * real row, the club's plan is read by the app's own reader (`limitStatus`), and the plan panel is the
 * one the real club settings page draws from those rows. Cases marked RED ON MAIN are the fault and go
 * green with the cure; cases marked CONTROL are green on main and must stay green, so a cure that
 * refuses too much is caught as surely as one that refuses too little. The table, with the reason
 * each red is the fault: hard-cases-delayed-pay-2026-12-22.md in the team's notes.
 *
 * THE WORDS are the ruling's, written out here in full and compared whole: a cure that says
 * something near them is not the ruling. The only latitude taken is typographic: a curly apostrophe
 * reads as a straight one, and runs of white space as one space.
 *
 * Fixture rows carry the zz-audit-delayed-pay mark, invented names and example.invalid addresses,
 * and are deleted in a finally.
 *
 *   npx vitest run --config vitest.audit.config.ts a-bank-payment
 */

const jar = vi.hoisted(() => new Map<string, string>());
/** What the browser's address bar holds when the club settings page is drawn (`?billing=success` on return). */
const viewing = vi.hoisted(() => ({ search: "" }));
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
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useSearchParams: () => new URLSearchParams(viewing.search),
}));
vi.mock("stripe", async () => ({ default: (await import("./stand-in-stripe")).StandInStripe }));
/**
 * M4: TourneyHQ's own owner gives a club a plan on /owner (the real `setClubPlan`). The fixture's owner is an
 * invented address, made an owner here and nowhere else; every other address is asked of the real list.
 */
const TOURNEYHQ_OWNER = vi.hoisted(() => /^zz-audit-delayed-pay-[a-z0-9-]+-tourneyhq-owner@example\.invalid$/);
vi.mock("@/lib/owner", async (original) => {
  const real = await original<typeof import("@/lib/owner")>();
  return {
    ...real,
    isOwner: (email: string | null | undefined, allowList?: string) =>
      TOURNEYHQ_OWNER.test((email ?? "").trim().toLowerCase()) || real.isOwner(email, allowList),
  };
});

import { createSession } from "@/lib/auth";
import { startCheckout, type BillingResult } from "@/app/actions/billing";
import { deleteClub } from "@/app/actions/club-deletion";
import { setClubPlan } from "@/app/actions/owner";
import { registerForEvent } from "@/app/actions/register";
import { POST } from "@/app/api/stripe/webhook/route";
import { applySubscriptionWrite, handleStripeEvent, type EventDeps } from "@/lib/services/billing";
import { limitStatus } from "@/lib/services/limits";
import { saveLimitOverride, storedLimitOverrides } from "@/lib/services/platform-limits";
import { LAPSED_ARCHIVE_TERMS, PLANS } from "@/lib/plans";
import {
  StandInStripe,
  WEBHOOK_SIGNATURE,
  asPageIsClosed,
  beforeNextOpenPageList,
  billPaidInManageBilling,
  calls,
  change,
  clubAlreadyPaying,
  debitClears,
  debitFails,
  misses,
  pagesAsked,
  payOnPage,
  renewalDebitStarted,
  resetWorld,
  rows,
  snapshot,
  stripeCancels,
  stripeLeavesUnpaid,
  wontClose,
  type StripeRow,
} from "./stand-in-stripe";

const prisma = new PrismaClient();
const MARK = "zz-audit-delayed-pay";
const email = (who: string) => `${MARK}-${who}@example.invalid`;

/*
 * THE RULED WORDS (Golf Product Lead, 22 Dec), with {Plan} the plan's own name: every case pays for
 * Society, whose name is Birdie (plans.ts; checked in beforeAll, so a rename reads as the fixture).
 */
/** (1) A second Pay refused while the first payment clears, to the owner and the treasurer alike. */
const STILL_CLEARING =
  "Your first payment is waiting to clear at the bank, so there is nothing more to pay. Bank payments can take several working days. Your Birdie plan starts here the day it clears.";
/** (2) The panel on return from Stripe, for every payment: nothing has been "received" yet. */
const BACK_FROM_STRIPE =
  "Thanks. Stripe has your payment. Your plan starts here as soon as it clears: usually within a minute for a card, or a few working days for a bank payment.";
/** (2) The panel on every later visit while the first payment clears: a status line, not an alert. */
const ON_ITS_WAY =
  "Payment on its way: your first payment for Birdie is clearing at the bank. Until it clears, the club stays on Par and Par's limits apply. There is nothing more to pay.";
/** (5) The panel after a FIRST payment bounced, in place of the renewal's "update the card". */
const FIRST_FAILED =
  "Your first payment for Birdie didn't go through, so the club is still on Par. Pay the open bill in Manage billing (a card is quickest) and Birdie starts when it clears.";
/** (5) A new Pay refused after a first payment bounced. */
const FIRST_FAILED_REFUSAL =
  "Your first payment for Birdie didn't go through. Pay that bill in Manage billing rather than starting a new one, so you are never charged twice.";
/** Today's words for a RENEWAL that bounced, which the ruling keeps (decision A4). */
const RENEWAL_FAILED = "The last payment didn't go through. Update the card in Manage billing — Stripe will try again.";
/*
 * Decided on the second read of the ruling (Golf Product Lead, independent, 22 Dec): the common case with cards
 * only is a payment that HAS cleared and whose news has not reached us yet, which (1) would misdescribe; and the
 * return line when the plan is already on, which (2) would contradict.
 */
/** A second Pay after the card was paid at Stripe, before Stripe's news reached us. */
const GONE_THROUGH = "Your payment has gone through, so there is nothing more to pay. Your Birdie plan appears here within a minute.";
/** The return line when the plan has already been given (the news won the race back from Stripe). */
const PLAN_IS_ON = "Thanks. Your Birdie plan is on.";
/** The part of (2) that says the plan is still to come. */
const STILL_TO_COME = "Your plan starts here as soon as it clears";
/*
 * M4 (Golf Product Lead, 23 Dec): the two sentences that name Par name the club's CURRENT plan instead, so a
 * club the TourneyHQ owner put on Eagle (`club`, whose name is Eagle: checked in beforeAll) reads its own plan.
 * Grandfathered limits (Golf Product Lead, 23 Dec): the limits clause follows `limitStatus(org).enforced`, the one
 * question the refusal asks, never `planTermsApply` alone. A club is held when the owner's master switch is on, or
 * it is on the published terms, or a payment provider is on its row; a club not held is told only that it stays.
 */
/** ON_ITS_WAY for a club on an owner-given Eagle that is held to Eagle's limits. */
const ON_ITS_WAY_ON_EAGLE =
  "Payment on its way: your first payment for Birdie is clearing at the bank. Until it clears, the club stays on Eagle and Eagle's limits apply. There is nothing more to pay.";
/** ON_ITS_WAY for a club on Par that is NOT held (`enforced` false: a grandfathered club, the master switch off): no limits clause. */
const ON_ITS_WAY_NOT_HELD =
  "Payment on its way: your first payment for Birdie is clearing at the bank. Until it clears, the club stays on Par. There is nothing more to pay.";
/** FIRST_FAILED for a club on an owner-given Eagle. */
const FIRST_FAILED_ON_EAGLE =
  "Your first payment for Birdie didn't go through, so the club is still on Eagle. Pay the open bill in Manage billing (a card is quickest) and Birdie starts when it clears.";
/** Any "Thanks. Your {Plan} plan is on.", which only a payment that CLEARED may say (M4). */
const ANY_PLAN_IS_ON = /Thanks\. Your \w+ plan is on\./;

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

/** Somebody at the club presses Pay for Society (Birdie) on Club settings → Your plan. */
async function pressPay(userId: string, interval: "month" | "year" = "month"): Promise<BillingResult> {
  jar.clear();
  expect(await createSession(userId), "the fixture's sign-in was refused").toBe(true);
  const result = await startCheckout("society", interval, "");
  // `checkoutUrl` answers any Stripe error with "Couldn't reach the payment page": a question the
  // stand-in cannot answer must not pass for a refusal.
  expect(misses, `the app asked the stand-in Stripe something it cannot answer (add it there): ${misses.join(", ")}`).toEqual([]);
  return result;
}

/** What a refused press said, a curly apostrophe read as a straight one. */
const refusalOf = (result: BillingResult) => (result.ok ? "" : result.error.replace(/[\u2018\u2019]/g, "'"));

/** The page the last press was handed, read from Stripe. */
function pageHandedOut(result: BillingResult): StripeRow {
  expect(result, "the press was not handed a payment page").toMatchObject({ ok: true });
  const url = result.ok ? result.url : "";
  const page = rows("checkout.session", (s) => s.url === url)[0];
  expect(page, `no page at Stripe has the url ${url}`).toBeDefined();
  return page;
}

const openPages = (customer: unknown) => rows("checkout.session", (s) => s.customer === customer && s.status === "open");

/** Ruling (6): the page is asked for cards only (Apple Pay and Google Pay come under "card"), and no dashboard configuration in their place. */
function askedForCardsOnly(page: StripeRow, who: string) {
  const asked = pagesAsked.get(page.id);
  expect(asked, `the stand-in has no record of what was asked for ${page.id}`).toBeDefined();
  expect(asked?.payment_method_types, `${who}: the payment page was not asked for cards only, so the Stripe dashboard decides how a club may pay (a bank debit leaves it on Par for days)`).toEqual(["card"]);
  expect(asked?.payment_method_configuration, `${who}: a dashboard payment-method configuration was asked for beside cards only`).toBeUndefined();
}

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

type Part = { type: unknown; props: Record<string, unknown> };
/** Every element a page answers with, and what each was handed. Its parts are not drawn. */
function partsOf(node: unknown, out: Part[] = []): Part[] {
  if (Array.isArray(node)) for (const n of node) partsOf(n, out);
  else if (isValidElement(node)) {
    const part = node as unknown as Part;
    out.push(part);
    for (const value of Object.values(part.props)) partsOf(value, out);
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'" };
/**
 * Markup with every tag taken out, the strip repeated until nothing changes, so no tag can survive by being split
 * across another (CodeQL js/incomplete-multi-character-sanitization; the same form #1883 used). React's comments
 * (`<!-- -->`, `<!--$-->`) hold no `>`, so the one tag pattern takes them too. React's static markup escapes `<` in
 * text and attributes, so for what this file renders the first pass already takes everything and the repeat finds nothing.
 */
function withoutTags(html: string): string {
  let text = html;
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.replace(/<[^>]+>/g, "");
  }
  return text;
}

/** The words of some markup as a person reads them: tags gone, entities read, one space between words. */
function textOf(html: string): string {
  return withoutTags(html)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (whole: string, name: string) => ENTITIES[name.toLowerCase()] ?? whole)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** The words inside each element drawn with this role, one entry per element. */
function linesWithRole(html: string, role: "status" | "alert"): string[] {
  const out: string[] = [];
  const opening = new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*\\brole="${role}"[^>]*>`, "gi");
  for (const m of html.matchAll(opening)) {
    const start = (m.index ?? 0) + m[0].length;
    const sameTag = new RegExp(`<(/?)${m[1]}\\b[^>]*>`, "gi");
    sameTag.lastIndex = start;
    let depth = 1;
    let end = html.length;
    for (let t = sameTag.exec(html); t; t = sameTag.exec(html)) {
      depth += t[1] ? -1 : 1;
      if (depth === 0) {
        end = t.index;
        break;
      }
    }
    out.push(textOf(html.slice(start, end)));
  }
  return out;
}

interface PanelSeen {
  text: string;
  statuses: string[];
  alerts: string[];
}

/**
 * The plan panel as somebody signed in sees it on Club settings: the real page is asked for itself over
 * the rows the webhook wrote (whatever it hands the panel), and the panel it chose is drawn. `search` is
 * the address bar (`billing=success` on return from Stripe).
 */
async function planPanelSeenBy(userId: string, search = ""): Promise<PanelSeen> {
  jar.clear();
  expect(await createSession(userId), "the fixture's sign-in was refused").toBe(true);
  viewing.search = search;
  try {
    const { default: ClubSettingsPage } = await import("@/app/(app)/organization/page");
    const { PlanPanel } = await import("@/components/PlanPanel");
    const panel = partsOf(await ClubSettingsPage()).find((p) => p.type === PlanPanel);
    expect(panel, "the club settings page drew no plan panel").toBeDefined();
    const html = renderToStaticMarkup(panel as unknown as ReactElement);
    expect(misses, `the club settings page asked the stand-in Stripe something it cannot answer (add it there): ${misses.join(", ")}`).toEqual([]);
    return { text: textOf(html), statuses: linesWithRole(html, "status"), alerts: linesWithRole(html, "alert") };
  } finally {
    viewing.search = "";
  }
}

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

/** HC4's journey: the first debit bounces days later, and Stripe's news arrives in any order, checkout day's last. */
async function firstDebitBounces(c: Club) {
  const debit = await bankDebitOnItsWay(c, "active", true);
  debitFails(debit.subscription);
  await stripeSends("invoice.payment_failed", debit.invoice);
  await stripeSends("customer.subscription.updated", debit.subscription);
  await stripeSends("checkout.session.async_payment_failed", debit.page.id);
  // Late and replayed news from checkout day, carrying that day's "active".
  await stripeSends("customer.subscription.created", debit.atCheckout.subscription);
  await stripeSends("checkout.session.completed", debit.atCheckout.page);
  return debit;
}

/** HC5's journey: the first debit bounces, Stripe's retries end, and Stripe cancels it or leaves it `unpaid`. */
async function firstDebitGivenUp(c: Club, endsAs: "canceled" | "unpaid") {
  const debit = await bankDebitOnItsWay(c, "active", true);
  debitFails(debit.subscription);
  await stripeSends("invoice.payment_failed", debit.invoice);
  await stripeSends("customer.subscription.updated", debit.subscription);
  if (endsAs === "canceled") {
    stripeCancels(debit.subscription);
    await stripeSends("customer.subscription.deleted", debit.subscription);
  } else {
    stripeLeavesUnpaid(debit.subscription);
    await stripeSends("customer.subscription.updated", debit.subscription);
  }
  return debit;
}

/**
 * HC4c / HC5f's journey (code review of #1891, S1): the first debit bounces and is never paid, and the
 * subscription crosses a billing date. Stripe raises the next month's bill on the SAME subscription (it
 * goes on invoicing one that is past due) and tries the debit again, which bounces too. Its latest invoice
 * is now a renewal (`subscription_cycle`), though no invoice of it was ever paid. `endsAs`: Stripe's
 * retries go on (`past_due`), or its failed-payment setting then leaves it `unpaid`.
 */
async function firstDebitBouncesThenRenewal(c: Club, endsAs: "past_due" | "unpaid") {
  const debit = await bankDebitOnItsWay(c, "active", true);
  debitFails(debit.subscription);
  await stripeSends("invoice.payment_failed", debit.invoice);
  await stripeSends("customer.subscription.updated", debit.subscription);
  // A billing date passes: the next bill, its debit taken, the subscription still past due.
  renewalDebitStarted(debit.subscription);
  const renewal = String(snapshot(debit.subscription).latest_invoice);
  await stripeSends("invoice.finalized", renewal);
  await stripeSends("customer.subscription.updated", debit.subscription);
  debitFails(debit.subscription);
  await stripeSends("invoice.payment_failed", renewal);
  await stripeSends("customer.subscription.updated", debit.subscription);
  if (endsAs === "unpaid") {
    stripeLeavesUnpaid(debit.subscription);
    await stripeSends("customer.subscription.updated", debit.subscription);
  }
  expect(
    [snapshot(debit.subscription).status, snapshot(renewal).billing_reason, rows("invoice", (i) => i.customer === debit.customer && i.status === "paid").length],
    "the fixture: Stripe holds the subscription as it ended, its latest invoice a renewal, and not one of its invoices paid",
  ).toEqual([endsAs, "subscription_cycle", 0]);
  return { ...debit, renewal };
}

/**
 * The owner deletes the club from Club settings → Delete club, typing its name exactly, so the only reason
 * left to refuse is what Stripe holds. Deleted, the action sends them on (`redirect`, which throws here).
 */
async function ownerDeletes(c: Club): Promise<{ deleted: boolean; error: string }> {
  jar.clear();
  expect(await createSession(c.ownerId), "the fixture's sign-in was refused").toBe(true);
  let outcome: { deleted: boolean; error: string };
  try {
    outcome = { deleted: false, error: (await deleteClub(`${MARK} ${c.who}`)).error };
  } catch (err) {
    if (!(err instanceof Error) || !err.message.startsWith("redirect ")) throw err;
    outcome = { deleted: true, error: "" };
  }
  // A question the stand-in cannot answer must not pass for a refusal (or for Stripe holding nothing).
  expect(misses, `deleting the club asked the stand-in Stripe something it cannot answer (add it there): ${misses.join(", ")}`).toEqual([]);
  return outcome;
}

const clubStillThere = async (c: Club) => (await prisma.organization.count({ where: { id: c.orgId } })) === 1;

/**
 * The webhook's handler as a caller that asks Stripe for the subscription WITHOUT its latest invoice (main's own
 * route did; a reconcile or a list written later might), applying through the real `applySubscriptionWrite`.
 */
async function unexpandedReads(subscription: string): Promise<EventDeps> {
  const stripe = new StandInStripe();
  const asked = await stripe.subscriptions.retrieve(subscription);
  expect(typeof asked.latest_invoice, "the fixture: asked without expand, Stripe names the latest invoice by its id only").toBe("string");
  return {
    retrieveSubscription: async (id) => (await stripe.subscriptions.retrieve(id)) as unknown as Awaited<ReturnType<EventDeps["retrieveSubscription"]>>,
    apply: (write) => applySubscriptionWrite(write),
  };
}

/** The club's row before checkout: held to the published terms (a club that joined after them), or grandfathered. */
const rowBeforeCheckout = (c: Club, planTermsApply: boolean) =>
  prisma.subscription.create({ data: { organizationId: c.orgId, plan: "free", planTermsApply } });

/** TourneyHQ's owner puts the club on a plan from /owner, by the club's name, as the owner would. */
async function tourneyHqOwnerGives(c: Club, plan: "club") {
  const owner = await prisma.user.create({
    data: { email: email(`${c.who}-tourneyhq-owner`), name: `TourneyHQ owner ${c.who}`, password: "x", emailVerifiedAt: new Date() },
  });
  jar.clear();
  expect(await createSession(owner.id), "the fixture's sign-in was refused").toBe(true);
  expect(await setClubPlan(`${MARK} ${c.who}`, plan), `the fixture: TourneyHQ's owner could not put the club on ${plan}`).toMatchObject({ ok: true });
  expect(await planOf(c), `the fixture: the club is on the plan the owner gave it`).toBe(plan);
}

/** The club's state that a payment which bought nothing must leave exactly as it was, to the millisecond. */
async function standing(c: Club) {
  const sub = await subscriptionRow(c);
  return {
    plan: await planOf(c),
    archivedAt: (await archivedAt(c))?.getTime() ?? null,
    lapsedAt: sub?.lapsedAt?.getTime() ?? null,
    planTermsApply: sub?.planTermsApply ?? null,
  };
}

/** Where the owner's master switch and the tiers' limit overrides are kept (`platform-limits.ts`). */
const LIMITS_SETTING = "limits";

/**
 * The owner's master switch (`enforce`), saved by the app's own `saveLimitOverride` as the owner console saves it,
 * for one case only, and put back exactly as it was in a `finally`: the stored row is shared by every club in the
 * database. No tier's numbers are overridden while it is set, so each plan holds its own published limits.
 */
async function withMasterSwitch(enforce: boolean, run: () => Promise<void>): Promise<void> {
  const before = await prisma.platformSetting.findUnique({ where: { key: LIMITS_SETTING } });
  try {
    await saveLimitOverride({ enforce, plans: {} });
    expect((await storedLimitOverrides()).enforce, `the fixture: the owner's master switch is not ${enforce ? "on" : "off"}`).toBe(enforce);
    await run();
  } finally {
    if (before) {
      await prisma.platformSetting.upsert({
        where: { key: LIMITS_SETTING },
        update: { value: before.value },
        create: { key: LIMITS_SETTING, value: before.value },
      });
    } else {
      await prisma.platformSetting.deleteMany({ where: { key: LIMITS_SETTING } });
    }
  }
}

/**
 * Ten are in a tournament of the club's and an eleventh enters on its entry link, signed in as the address they
 * enter (the proof the link asks for). The tournament sets no limit of its own (capacity 0), so only the plan's
 * field of ten, when the club is held to it, keeps the eleventh out: a full field waitlists. Answers what the link
 * said and how many are in the field after.
 */
async function eleventhEnters(c: Club): Promise<{ ok: boolean; status: string | null; confirmed: number }> {
  expect(PLANS.free.limits.playersPerEvent, "the fixture: Par's field is no longer ten").toBe(10);
  const token = `${MARK}-${c.who}-entries-${process.pid}`;
  const event = await prisma.event.create({
    data: {
      organizationId: c.orgId,
      name: `${MARK} ${c.who} summer stableford`,
      status: "draft",
      shape: "single",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      registrationOpen: true,
      registrationApproval: "auto",
      registrationToken: token,
      shareToken: `${token}-share`,
    },
  });
  for (let i = 1; i <= 10; i += 1) {
    await prisma.player.create({
      data: { eventId: event.id, name: `Entrant ${c.who} ${i}`, email: email(`${c.who}-entrant-${i}`), status: "confirmed", seed: i },
    });
  }
  const eleventh = await prisma.user.create({
    data: { email: email(`${c.who}-entrant-11`), name: `Entrant ${c.who} 11`, password: "x", emailVerifiedAt: new Date() },
  });
  jar.clear();
  expect(await createSession(eleventh.id), "the fixture's sign-in was refused").toBe(true);
  const result = await registerForEvent(token, { name: `Entrant ${c.who} 11`, email: email(`${c.who}-entrant-11`), handicap: "12", handicapType: "18" });
  const confirmed = await prisma.player.count({ where: { eventId: event.id, status: "confirmed" } });
  return { ok: result.ok, status: result.status ?? null, confirmed };
}

beforeAll(async () => {
  // The fixture's premise: the ruled words name Society by its own name.
  expect(PLANS.society.name, "the plan these cases pay for is no longer called Birdie: write its name into the ruled words").toBe("Birdie");
  expect(PLANS.club.name, "the plan M4's owner gives is no longer called Eagle: write its name into the ruled words").toBe("Eagle");
  expect(PLANS.free.name, "Par is no longer called Par: write its name into the ruled words").toBe("Par");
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
  it("HC1 (RED ON MAIN): while the first payment is still clearing, the club is not on the plan it has not paid for, and the panel says the payment is on its way", async () => {
    const c = await club("hc1");
    // A club that joined on the published terms, as every new club does (`createOrganizationWithOwner`): Par's
    // limits hold it, so the panel must say so. A grandfathered club is told otherwise (M4d, 23 Dec).
    await rowBeforeCheckout(c, true);
    const debit = await bankDebitOnItsWay(c, "active", true);
    // Stripe retries an event it is not sure arrived: the same news twice changes nothing.
    await stripeSends("checkout.session.completed", debit.atCheckout.page);
    expect(rows("payment_intent", (p) => p.id === debit.paymentIntent)[0].status, "the fixture: the debit is on its way").toBe("processing");
    expect(
      await planOf(c),
      "the club was given Society at checkout, while its first bank payment is still processing: nothing has been paid yet",
    ).toBe("free");
    // A later visit to Club settings → Plan (no ?billing= in the address).
    const later = await planPanelSeenBy(c.ownerId);
    expect(
      later.statuses.join(" | "),
      "on a later visit the panel does not say, as a status line, that the first payment is clearing and Par's limits apply until it does",
    ).toContain(ON_ITS_WAY);
    expect(later.alerts.join(" | "), "a payment on its way is said as an alert, not a status").not.toContain("Payment on its way");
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
    // live endpoint is sent is the dashboard's setting, not seen here (ruling, owner item A).
    const c = await club("hc2b");
    const debit = await bankDebitOnItsWay(c, "active", false);
    await stripeSends("checkout.session.completed", debit.page.id);
    debitClears(debit.subscription);
    await stripeSends("checkout.session.async_payment_succeeded", debit.page.id);
    expect(await planOf(c), "the debit cleared and Checkout said so, but the club is not on Society").toBe("society");
  });

  it("HC3 (RED ON MAIN): a second Pay while the first debit clears is refused in the ruled words, to the owner and to the treasurer", async () => {
    const c = await club("hc3");
    const debit = await bankDebitOnItsWay(c, "active", true);
    for (const [who, userId] of [["owner", c.ownerId], ["treasurer", c.treasurerId]] as const) {
      const again = await pressPay(userId);
      expect(again.ok, `the ${who} was handed a second payment page while the first payment is clearing: the club can pay twice`).toBe(false);
      expect(openPages(debit.customer), `a payment page is left open at Stripe after the ${who}'s refused press`).toEqual([]);
      expect(refusalOf(again), `the ${who} is not told, in the ruled words, that the first payment is waiting to clear and there is nothing more to pay`).toBe(STILL_CLEARING);
    }
  });

  it("HC3b (RED ON MAIN): before Stripe's news reaches us, a second Pay is still refused in the ruled words", async () => {
    const c = await club("hc3b");
    const debit = await bankDebitOnItsWay(c, "active", false);
    const again = await pressPay(c.ownerId);
    expect(again.ok, "a second payment page was handed out while the first bank payment is clearing: the club can pay twice").toBe(false);
    expect(openPages(debit.customer), "a payment page is left open at Stripe after the refused press").toEqual([]);
    expect(refusalOf(again), "the secretary is not told, in the ruled words, that the first payment is waiting to clear").toBe(STILL_CLEARING);
  });

  it("HC3c (RED ON MAIN): the same when Stripe holds the subscription as incomplete while the debit clears", async () => {
    // #1827 lets an `incomplete` subscription through on purpose, so a declined CARD can be tried
    // again. A debit that is `processing` is not declined: it is on its way, and paying again is twice.
    const c = await club("hc3c");
    const debit = await bankDebitOnItsWay(c, "incomplete", false);
    const again = await pressPay(c.ownerId);
    expect(again.ok, "a second payment page was handed out while the first bank payment is clearing: the club can pay twice").toBe(false);
    expect(openPages(debit.customer)).toEqual([]);
    expect(refusalOf(again), "the secretary is not told, in the ruled words, that the first payment is waiting to clear").toBe(STILL_CLEARING);
  });

  it("HC3d (CONTROL): a page somebody left unpaid, closed by Stripe, does not stop the club paying", async () => {
    const c = await club("hc3d");
    const first = pageHandedOut(await pressPay(c.ownerId));
    change(first.id, { status: "expired" });
    const again = await pressPay(c.ownerId);
    expect(again, "a club that never paid is refused a payment page").toMatchObject({ ok: true });
  });

  it("HC4 (RED ON MAIN): a debit that bounces days later leaves the club on Par, whatever order Stripe's news comes in, and the panel says the first payment failed", async () => {
    const c = await club("hc4");
    await firstDebitBounces(c);
    expect(await planOf(c), "the first bank payment failed, but the club is still on Society: it never paid").toBe("free");
    expect(await archivedAt(c), "the club's tournament was archived over a payment that never cleared").toBeNull();
    const panel = await planPanelSeenBy(c.ownerId);
    expect(panel.text, "the panel does not say, in the ruled words, that the first payment failed and the club is on Par until the open bill is paid").toContain(FIRST_FAILED);
    expect(panel.text, "a first payment that bounced is shown the renewal's 'update the card' alert: it never had a plan to renew").not.toContain(RENEWAL_FAILED);
  });

  it("HC4b (RED ON MAIN): after the first debit bounced, a new Pay is refused in the ruled words and no page is left open: the open bill is paid in Manage billing", async () => {
    const c = await club("hc4b");
    const debit = await firstDebitBounces(c);
    const again = await pressPay(c.ownerId);
    expect(again.ok, "a new payment page was handed out beside a past-due first payment: Stripe's retry could charge the club twice").toBe(false);
    expect(openPages(debit.customer), "a payment page is left open at Stripe after the refused press").toEqual([]);
    expect(refusalOf(again), "the secretary is not told, in the ruled words, to pay the first bill in Manage billing rather than start a new one").toBe(FIRST_FAILED_REFUSAL);
  });

  for (const termsBefore of [true, false]) {
    for (const [row, endsAs] of [["HC5", "canceled"], ["HC5b", "unpaid"]] as const) {
      it(`${row} (RED ON MAIN): when Stripe gives up on that first payment (${endsAs}), nothing is archived, nothing lapses, and the club's terms stay as they were (${termsBefore})`, async () => {
        const c = await club(`${row.toLowerCase()}-${endsAs}-${termsBefore}`);
        // The club's row before checkout: held to Par's published terms (joined after them), or grandfathered.
        await prisma.subscription.create({ data: { organizationId: c.orgId, plan: "free", planTermsApply: termsBefore } });
        await firstDebitGivenUp(c, endsAs);
        expect(await archivedAt(c), "a club whose first payment never cleared had its live tournament locked read-only as a lapsed paid club").toBeNull();
        const sub = await subscriptionRow(c);
        expect(sub?.lapsedAt ?? null, "the club is recorded as a paid plan that lapsed").toBeNull();
        expect(await planOf(c)).toBe("free");
        expect(
          sub?.planTermsApply,
          termsBefore
            ? "the club's published terms were changed by a payment that never cleared"
            : "a grandfathered club was put on Par's published terms for having tried to pay: a bounced payment cost it its standing",
        ).toBe(termsBefore);
        const panel = await planPanelSeenBy(c.ownerId);
        expect(panel.text, "the fixture: the club settings page drew its plan panel").toContain("Compare plans");
        expect(panel.text, "the panel tells a club that never paid that its subscription ended and its tournaments are read-only").not.toMatch(/subscription ended|kept read-only/i);
        expect(panel.text, "the panel shows the lapsed archive's terms to a club that never had a paid plan").not.toContain(LAPSED_ARCHIVE_TERMS);
      });
    }
  }

  it("HC5c (CONTROL): once Stripe has cancelled the first payment that never cleared, Pay hands out a fresh page", async () => {
    const c = await club("hc5c");
    const first = await firstDebitGivenUp(c, "canceled");
    const fresh = pageHandedOut(await pressPay(c.ownerId));
    expect(fresh.id, "the old, completed page was handed out again").not.toBe(first.page.id);
    expect(openPages(first.customer).map((p) => p.id), "exactly the fresh page is open at Stripe").toEqual([fresh.id]);
  });

  it("HC5e (RED ON MAIN): while Stripe leaves that first payment unpaid, its bill still open, a new Pay is refused in the ruled words and no page is left open", async () => {
    // Second read, 22 Dec (DECIDED): `unpaid` is not ended at Stripe; paying its open bill brings it back, so a
    // fresh page beside it is two subscriptions and two charges. A fresh page only on `canceled` (HC5c) or
    // `incomplete_expired`.
    const c = await club("hc5e");
    const first = await firstDebitGivenUp(c, "unpaid");
    expect(rows("subscription", (s) => s.id === first.subscription)[0].status, "the fixture: Stripe holds the first subscription as unpaid").toBe("unpaid");
    const again = await pressPay(c.ownerId);
    expect(again.ok, "a new payment page was handed out beside an unpaid first subscription whose bill is still open: the club could be charged twice").toBe(false);
    expect(openPages(first.customer), "a payment page is left open at Stripe after the refused press").toEqual([]);
    expect(refusalOf(again), "the secretary is not told, in the ruled words, to pay the first bill in Manage billing rather than start a new one").toBe(FIRST_FAILED_REFUSAL);
  });

  /*
   * Code review of #1891 (23 Dec), S1: "never paid" must be asked of EVERY invoice of the subscription, not
   * of the latest. A first payment that bounced and was never paid stays never paid when the next bill is
   * raised. Ruling (3): "a club whose first payment never cleared gets no archive and no lapse. Its plan is
   * Par. `planTermsApply` stays exactly as it was before checkout", "whether Stripe ends the subscription as
   * `canceled` or as `unpaid`"; and "The archive and lapse notices ... never show for such a club".
   */
  for (const termsBefore of [true, false]) {
    for (const [row, endsAs] of [["HC4c", "past_due"], ["HC5f", "unpaid"]] as const) {
      it(`${row} (RED ON MAIN): a first debit that bounced and was never paid, a billing date later (${endsAs}, the latest bill a renewal): no plan, nothing archived, nothing lapses, terms as they were (${termsBefore}); the first payment's words, and a Pay refused in them`, async () => {
        const c = await club(`${row.toLowerCase()}-${termsBefore}`);
        await rowBeforeCheckout(c, termsBefore);
        const journey = await firstDebitBouncesThenRenewal(c, endsAs);
        expect(await archivedAt(c), "a club that never paid had its live tournament locked read-only as a lapsed paid club, because the latest bill was a renewal").toBeNull();
        const sub = await subscriptionRow(c);
        expect(sub?.lapsedAt ?? null, "a club that never paid is recorded as a paid plan that lapsed, because the latest bill was a renewal").toBeNull();
        expect(await planOf(c), "a club that never paid a single bill was given the paid plan once the next bill was raised").toBe("free");
        expect(
          sub?.planTermsApply,
          termsBefore
            ? "the club's published terms were changed by a subscription that was never paid"
            : "a grandfathered club was put on Par's published terms by a subscription that was never paid",
        ).toBe(termsBefore);
        const panel = await planPanelSeenBy(c.ownerId);
        expect(panel.text, "the fixture: the club settings page drew its plan panel").toContain("Compare plans");
        expect(panel.text, "the panel tells a club that never paid that its subscription ended and its tournaments are read-only").not.toMatch(/subscription ended|kept read-only/i);
        expect(panel.text, "the panel shows the lapsed archive's terms to a club that never had a paid plan").not.toContain(LAPSED_ARCHIVE_TERMS);
        // Ruled 23 Dec (HC4c/HC5f): never paid is the first-payment state however many bills Stripe has raised since.
        expect(panel.alerts.join(" | "), "a club that never paid a bill is not told, as an alert in the ruled words, that its first payment failed and it is on Par").toContain(FIRST_FAILED);
        expect(panel.text, "a club that never paid a bill is told the renewal's 'update the card', as if its plan were on and Stripe would sort it out").not.toContain(RENEWAL_FAILED);
        const again = await pressPay(c.ownerId);
        expect(again.ok, "a new payment page was handed out beside a subscription whose bills are still open: the club could be charged twice").toBe(false);
        expect(openPages(journey.customer), "a payment page is left open at Stripe after the refused press").toEqual([]);
        expect(refusalOf(again), "the secretary is not told, in the ruled words, to pay the first bill in Manage billing rather than start a new one").toBe(FIRST_FAILED_REFUSAL);
      });
    }
  }

  it("HC4d (CONTROL): once HC4c's FIRST bill is paid in Manage billing, the club has paid once: the plan is given, and the open renewal is an ordinary past-due bill with today's renewal words", async () => {
    // Ruled 23 Dec: no sentence of its own for "two open bills"; the hand-over to the renewal's words needs no code.
    const c = await club("hc4d");
    await rowBeforeCheckout(c, true);
    const journey = await firstDebitBouncesThenRenewal(c, "past_due");
    billPaidInManageBilling(journey.invoice);
    await stripeSends("invoice.paid", journey.invoice);
    expect(
      [snapshot(journey.subscription).status, snapshot(journey.invoice).status, snapshot(journey.renewal).status],
      "the fixture: the first bill is paid at Stripe, the renewal still open, the subscription past due",
    ).toEqual(["past_due", "paid", "open"]);
    expect(await planOf(c), "the club paid its first bill, but is not on Birdie: a past-due renewal is a reminder, not a lockout (A4)").toBe("society");
    expect((await subscriptionRow(c))?.status).toBe("past_due");
    expect(await archivedAt(c)).toBeNull();
    const panel = await planPanelSeenBy(c.ownerId);
    expect(panel.alerts.join(" | "), "a club that has paid once and whose renewal is open is not given today's 'update the card' alert").toContain(RENEWAL_FAILED);
    expect(panel.text, "a club whose first bill is paid is still told its first payment failed").not.toContain("Your first payment for Birdie");
  });

  it("HC11 (RED ON MAIN): read without its latest invoice, the webhook's handler does not give the plan by the subscription's status alone", async () => {
    // Code review of #1891, M1: a reading that cannot see the invoice must fail CLOSED. Today's routes ask
    // Stripe with `expand`; a caller written later (a reconcile, a list) that forgets it, or main's own route
    // (`stripe.subscriptions.retrieve(id)`, no expand), hands `subscriptionWrite` an invoice id, not an invoice.
    // NB src/lib/domain/__tests__/billing.test.ts on #1891 ("with no invoice read, the status alone",
    // `latest_invoice: "in_zz"` -> plan "club", active) pins the opposite. Left as it is: the builder judges it.
    const c = await club("hc11");
    const debit = await bankDebitOnItsWay(c, "active", false);
    const withoutInvoice = await unexpandedReads(debit.subscription);
    await handleStripeEvent({ type: "checkout.session.completed", data: { object: snapshot(debit.page.id) } }, withoutInvoice);
    await handleStripeEvent({ type: "customer.subscription.created", data: { object: snapshot(debit.subscription) } }, withoutInvoice);
    expect(
      await planOf(c),
      "read without its invoice, an active subscription whose first debit is still processing gave the club Society: by its status alone, before any money cleared",
    ).toBe("free");
    // And the row is not left unable to take the plan when it is paid: the real webhook, as Stripe sends it.
    debitClears(debit.subscription);
    await stripeSends("invoice.paid", debit.invoice);
    expect(await planOf(c), "the debit cleared and Stripe said so, but the club is not on Society").toBe("society");
  });

  /*
   * Code review of #1891, M3: deleting the club is refused while Stripe holds a first payment for it, asked of
   * Stripe and not only of our row. Stripe holds the subscription `incomplete` (which writes no row), or its
   * news has not reached us yet; deleted then, Stripe goes on billing a club nobody can cancel for.
   */
  const deletionCases = [
    ["HC12", "a debit on its way, Stripe holding the subscription incomplete, its news arrived", "bank-debit", "incomplete", true],
    ["HC12b", "a debit on its way, Stripe holding the subscription active, its news not yet arrived", "bank-debit", "active", false],
    ["HC12c", "a card paid at Stripe, its news not yet arrived", "card", "active", false],
  ] as const;
  for (const [row, what, by, held, told] of deletionCases) {
    it(`${row} (RED ON MAIN): the owner cannot delete the club while Stripe holds its first payment: ${what}`, async () => {
      const c = await club(row.toLowerCase());
      if (by === "card") {
        payOnPage(pageHandedOut(await pressPay(c.ownerId)).id, "card");
      } else {
        await bankDebitOnItsWay(c, held, told);
      }
      expect(await planOf(c), "the fixture: no plan has reached the club's row").toBe("free");
      const attempt = await ownerDeletes(c);
      expect(attempt.deleted, `the club was deleted while Stripe holds its first payment (${what}): Stripe goes on billing a club nobody can cancel for`).toBe(false);
      expect(await clubStillThere(c)).toBe(true);
      expect(attempt.error, "the deletion was refused for the typed name, not for the payment at Stripe").not.toMatch(/exactly as it appears/i);
    });
  }

  it("HC12d (CONTROL): a club whose only payment page was left unpaid and closed by Stripe can still be deleted", async () => {
    // Guards a cure that refuses every club with a Stripe customer: nothing is held at Stripe here.
    const c = await club("hc12d");
    const first = pageHandedOut(await pressPay(c.ownerId));
    change(first.id, { status: "expired" });
    const attempt = await ownerDeletes(c);
    expect(attempt, "a club with nothing at Stripe but a closed, unpaid page was refused deletion").toEqual({ deleted: true, error: "" });
    expect(await clubStillThere(c)).toBe(false);
  });
});

describe("paying by card, what the page is asked for and what the panel says, and a club that already pays", () => {
  it("HC6 (RED ON MAIN, its last check): a card settles on the page, the plan is there at once, a second Pay is refused, and the page offered cards only", async () => {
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
    // Last, so a red here says the controls above held: only the ask for cards only is missing.
    askedForCardsOnly(page, "HC6");
  });

  it("HC3e (RED ON MAIN): the card is paid at Stripe and its news has not reached us; a second Pay is refused, saying the payment has gone through, never the bank's words", async () => {
    // With cards only, the common case (second read, 22 Dec): the subscription stands `active` and PAID at Stripe,
    // our webhook has not arrived, and the secretary presses Pay again.
    const c = await club("hc3e");
    const page = pageHandedOut(await pressPay(c.ownerId));
    const paid = payOnPage(page.id, "card");
    expect(
      [snapshot(paid.subscription).status, snapshot(paid.invoice).status, snapshot(page.id).payment_status],
      "the fixture: Stripe holds the subscription active and its first invoice paid",
    ).toEqual(["active", "paid", "paid"]);
    expect(await planOf(c), "the fixture: Stripe's news has not reached us, so no plan is given yet").toBe("free");
    const again = await pressPay(c.ownerId);
    expect(again.ok, "a second payment page was handed out after the card was paid: the club can pay twice").toBe(false);
    expect(openPages(page.customer), "a payment page is left open at Stripe after the refused press").toEqual([]);
    expect(refusalOf(again), "a paid card is told it is waiting to clear at the bank: untrue for a card").not.toBe(STILL_CLEARING);
    expect(refusalOf(again), "the secretary is not told, in the ruled words, that the payment has gone through and the plan appears within a minute").toBe(GONE_THROUGH);
  });

  it("HC9 (RED ON MAIN): every payment page is asked of Stripe for cards only, monthly and yearly alike", async () => {
    for (const interval of ["month", "year"] as const) {
      const c = await club(`hc9-${interval}`);
      askedForCardsOnly(pageHandedOut(await pressPay(c.ownerId, interval)), `paying ${interval}ly`);
    }
  });

  it("HC10 (RED ON MAIN): back from Stripe, the panel says Stripe has the payment and the plan starts when it clears, and never 'received'", async () => {
    // A card, back before Stripe's news reaches us (no plan given yet); and a bank debit, its checkout news arrived.
    const byCard = await club("hc10-card");
    payOnPage(pageHandedOut(await pressPay(byCard.ownerId)).id, "card");
    const byDebit = await club("hc10-debit");
    await bankDebitOnItsWay(byDebit, "active", true);
    for (const [how, c] of [["card", byCard], ["bank debit", byDebit]] as const) {
      const back = await planPanelSeenBy(c.ownerId, "billing=success");
      expect(back.text, `back from paying by ${how}, the panel does not say the ruled return words`).toContain(BACK_FROM_STRIPE);
      expect(back.text, `back from paying by ${how}, the panel says the payment was received before the money has cleared`).not.toMatch(/received/i);
    }
  });

  it("HC10c (RED ON MAIN): back from Stripe when the plan is already on, the panel says so and not that the plan is still to come", async () => {
    // The webhook won the race back from Stripe, the usual case for a card (second read, 22 Dec).
    const c = await club("hc10c");
    const page = pageHandedOut(await pressPay(c.ownerId));
    const paid = payOnPage(page.id, "card");
    await stripeSends("checkout.session.completed", page.id);
    await stripeSends("customer.subscription.created", paid.subscription);
    await stripeSends("invoice.paid", paid.invoice);
    expect(await planOf(c), "the fixture: the plan was given before the secretary was back from Stripe").toBe("society");
    const back = await planPanelSeenBy(c.ownerId, "billing=success");
    expect(back.text, "back from Stripe with the plan already on, the panel does not say, in the ruled words, that the plan is on").toContain(PLAN_IS_ON);
    expect(back.text, "the panel says the plan starts when the payment clears, under a plan that is already on").not.toContain(STILL_TO_COME);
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

  it("HC8 (CONTROL): a paying club whose renewal debit bounces keeps its plan as past due, nothing is archived, and the panel keeps today's renewal words (A4)", async () => {
    const { c, subscription } = await payingByDebit("hc8");
    renewalDebitStarted(subscription);
    debitFails(subscription);
    await stripeSends("invoice.payment_failed", String(snapshot(subscription).latest_invoice));
    await stripeSends("customer.subscription.updated", subscription);
    expect(await planOf(c), "past due is a reminder, not a lockout: the club that paid lost its plan").toBe("society");
    expect((await subscriptionRow(c))?.status).toBe("past_due");
    expect(await archivedAt(c)).toBeNull();
    const panel = await planPanelSeenBy(c.ownerId);
    expect(panel.alerts.join(" | "), "a renewal that bounced no longer gets today's 'update the card' alert").toContain(RENEWAL_FAILED);
    expect(panel.text, "a renewal that bounced is told the FIRST payment's words: this club has paid before").not.toContain("Your first payment for Birdie");
  });

  it("HC8b (CONTROL): a paying club whose renewal debit bounced and that Stripe then leaves unpaid lapses as a paid club does", async () => {
    // Guards HC4c / HC5f's cure from the other side: a subscription with a PAID first bill whose latest is an
    // unpaid renewal has paid before, and `unpaid` lapses it (decision A8), archive and terms with it.
    const { c, subscription } = await payingByDebit("hc8b");
    renewalDebitStarted(subscription);
    debitFails(subscription);
    await stripeSends("invoice.payment_failed", String(snapshot(subscription).latest_invoice));
    await stripeSends("customer.subscription.updated", subscription);
    stripeLeavesUnpaid(subscription);
    await stripeSends("customer.subscription.updated", subscription);
    expect(await archivedAt(c), "a club that paid and then stopped paying was not archived when Stripe left it unpaid").not.toBeNull();
    const sub = await subscriptionRow(c);
    expect(sub?.lapsedAt, "a paid plan that Stripe left unpaid is not recorded as lapsed").not.toBeNull();
    expect(sub?.planTermsApply, "a lapsed paid club is not put on Par's published terms").toBe(true);
    expect(await planOf(c)).toBe("free");
  });

  it("HC11b (CONTROL): a reading that cannot see the invoice fails closed by leaving a paying club's row alone, never by writing Par", async () => {
    // Ruled 23 Dec, condition (a) on HC11: "closed means the row is LEFT ALONE, not written to Par, so a club
    // already paying keeps its plan (HC7, HC8 stay green)". HC7's and HC8's renewals, read without the invoice.
    const { c, subscription } = await payingByDebit("hc11b");
    const withoutInvoice = await unexpandedReads(subscription);
    const kept = async () => {
      const sub = await subscriptionRow(c);
      return { plan: await planOf(c), lapsedAt: sub?.lapsedAt ?? null, archivedAt: await archivedAt(c), planTermsApply: sub?.planTermsApply ?? null };
    };
    const before = await kept();
    expect(before.plan, "the fixture: the club is paying for Birdie").toBe("society");
    renewalDebitStarted(subscription);
    await handleStripeEvent({ type: "customer.subscription.updated", data: { object: snapshot(subscription) } }, withoutInvoice);
    expect(await kept(), "read without its invoice, a paying club's renewal on its way took its plan, archived it, lapsed it or changed its terms").toEqual(before);
    debitFails(subscription);
    await handleStripeEvent({ type: "invoice.payment_failed", data: { object: snapshot(String(snapshot(subscription).latest_invoice)) } }, withoutInvoice);
    expect(await kept(), "read without its invoice, a paying club whose renewal bounced was put on Par, archived, lapsed or had its terms changed").toEqual(before);
  });

  it("HC5d (RED ON MAIN): a club whose paid plan lapsed stays archived and lapsed while its new first payment clears, and after that payment fails", async () => {
    // Second read, 22 Dec: "no archive and no lapse" for a first payment that never cleared must not be built as
    // "clear the archive and the lapse". Nothing is opened before the money clears, and a failure hands nothing back.
    const { c, subscription: before } = await payingByDebit("hc5d");
    // The paid plan ends: Stripe cancels it and says so; the club lapses as a paid club does.
    stripeCancels(before);
    await stripeSends("customer.subscription.deleted", before);
    /** The lapsed club's state, to the millisecond: its tournament's archive, its lapse, its terms and its plan. */
    const now = async () => {
      const sub = await subscriptionRow(c);
      return {
        archivedAt: (await archivedAt(c))?.getTime() ?? null,
        lapsedAt: sub?.lapsedAt?.getTime() ?? null,
        planTermsApply: sub?.planTermsApply ?? null,
        plan: await planOf(c),
      };
    };
    const lapsed = await now();
    expect(lapsed.archivedAt, "the fixture: the lapsed club's tournament is archived").not.toBeNull();
    expect(lapsed.lapsedAt, "the fixture: the club is recorded as lapsed").not.toBeNull();
    expect(lapsed.plan, "the fixture: a lapsed club is on Par").toBe("free");
    // It subscribes again, by bank debit; the first payment is on its way.
    const debit = await bankDebitOnItsWay(c, "active", true);
    expect(await now(), "while the new first payment clears, the lapsed club's archive was lifted or its lapse cleared: paid-plan work handed back before any money cleared").toEqual(lapsed);
    // The debit bounces.
    debitFails(debit.subscription);
    await stripeSends("invoice.payment_failed", debit.invoice);
    await stripeSends("customer.subscription.updated", debit.subscription);
    await stripeSends("checkout.session.async_payment_failed", debit.page.id);
    expect(await now(), "after the new first payment bounced, the lapsed club is not exactly as it was before checkout").toEqual(lapsed);
    // Stripe gives up and cancels it.
    stripeCancels(debit.subscription);
    await stripeSends("customer.subscription.deleted", debit.subscription);
    expect(await now(), "after Stripe cancelled the payment that never cleared, the lapsed club is not exactly as it was before checkout").toEqual(lapsed);
  });

  it("HC5g (RED ON MAIN): Stripe's late retry of the OLD subscription's cancellation does not replace the row of the new first payment that is clearing", async () => {
    // Code review of #1891, M2. Stripe retries an event it is not sure arrived, for days. HC5d's start: a club
    // whose paid plan lapsed subscribes again by bank debit, the payment on its way and its news in.
    const { c, subscription: old } = await payingByDebit("hc5g");
    stripeCancels(old);
    await stripeSends("customer.subscription.deleted", old);
    const debit = await bankDebitOnItsWay(c, "active", true);
    const fields = async () => {
      const sub = await subscriptionRow(c);
      return {
        providerSubscriptionId: sub?.providerSubscriptionId ?? null,
        status: sub?.status ?? null,
        plan: sub?.plan ?? null,
        lapsedAt: sub?.lapsedAt?.getTime() ?? null,
        planTermsApply: sub?.planTermsApply ?? null,
      };
    };
    const clearing = await fields();
    expect(clearing.providerSubscriptionId, "the fixture: the club's row is the new subscription's").toBe(debit.subscription);
    // Stripe sends the old subscription's cancellation again.
    await stripeSends("customer.subscription.deleted", old);
    expect(await fields(), "a late retry of the old subscription's cancellation replaced the row of the first payment now clearing").toEqual(clearing);
    const attempt = await ownerDeletes(c);
    expect(attempt.deleted, "after the old subscription's late cancellation, the club could be deleted while its new debit is being taken").toBe(false);
    const later = await planPanelSeenBy(c.ownerId);
    expect(later.statuses.join(" | "), "after the old subscription's late cancellation, the panel no longer says the first payment is on its way").toContain(ON_ITS_WAY);
  });
});

/*
 * M4 (Golf Product Lead, 23 Dec): "an owner-given plan survives a payment that bought nothing. The club keeps
 * exactly the plan it had before it pressed Pay, while the payment clears and if it never clears. Nothing
 * archived, no lapse, terms untouched." When the payment DOES clear, the paid plan replaces the given one.
 * Each club in M4a to M4c joined on the published terms, so it is HELD to Eagle's limits whatever the owner's
 * master switch says (asserted: the ruling's "stays on Eagle and Eagle's limits apply" is true only of a held
 * club), and TourneyHQ's owner put it on Eagle from /owner before anybody at the club pressed Pay for Birdie.
 * M4d and M4e are a grandfathered club on Par with the master switch set off, then on (Grandfathered limits,
 * Golf Product Lead, 23 Dec): the words and the eleventh entry must agree both ways.
 */
describe("a club on a plan TourneyHQ's owner gave it, paying for another by bank debit", () => {
  /** A club on the published terms, put on Eagle by TourneyHQ's owner, whose secretary pays for Birdie by debit (news in). */
  async function givenEagleThenPays(who: string) {
    const c = await club(who);
    await rowBeforeCheckout(c, true);
    await tourneyHqOwnerGives(c, "club");
    expect((await limitStatus(c.orgId)).enforced, "the fixture: a club on the published terms, given Eagle, is not held to Eagle's limits").toBe(true);
    const before = await standing(c);
    const debit = await bankDebitOnItsWay(c, "active", true);
    return { c, before, debit };
  }

  it("M4a (RED ON MAIN): while the payment for Birdie clears, the club stays on the Eagle it was given, and the panel says so in Eagle's name, never Par's", async () => {
    const { c, before, debit } = await givenEagleThenPays("m4a");
    expect(rows("payment_intent", (p) => p.id === debit.paymentIntent)[0].status, "the fixture: the debit is on its way").toBe("processing");
    expect(await planOf(c), "the club lost the Eagle TourneyHQ's owner gave it to a payment that has bought nothing yet").toBe("club");
    expect(await standing(c), "a payment still clearing changed the club's plan, archive, lapse or terms").toEqual(before);
    const later = await planPanelSeenBy(c.ownerId);
    expect(later.statuses.join(" | "), "on a later visit the panel does not say, in the ruled words, that the club stays on Eagle and Eagle's limits apply until the payment clears").toContain(ON_ITS_WAY_ON_EAGLE);
    const line = later.statuses.find((s) => s.includes("Payment on its way")) ?? "";
    expect(line, "a club on Eagle is told it stays on Par").not.toMatch(/\bPar\b/);
    // Back from Stripe: the plan on the row is the owner's gift, not a payment that cleared.
    const back = await planPanelSeenBy(c.ownerId, "billing=success");
    expect(back.text, "back from Stripe with the payment still clearing, the panel does not say the ruled return words").toContain(BACK_FROM_STRIPE);
    expect(back.text, "back from Stripe, a plan the owner gave is announced as if the payment had put it on").not.toMatch(ANY_PLAN_IS_ON);
  });

  for (const endsAs of ["canceled", "unpaid"] as const) {
    it(`M4b (RED ON MAIN): the payment for Birdie bounces and Stripe gives up on it (${endsAs}): Eagle at every step, nothing archived, no lapse, terms as before`, async () => {
      const { c, before, debit } = await givenEagleThenPays(`m4b-${endsAs}`);
      expect(await standing(c), "while the payment clears, the owner-given Eagle, the archive, the lapse or the terms changed").toEqual(before);
      debitFails(debit.subscription);
      await stripeSends("invoice.payment_failed", debit.invoice);
      await stripeSends("customer.subscription.updated", debit.subscription);
      await stripeSends("checkout.session.async_payment_failed", debit.page.id);
      expect(await standing(c), "after the payment for Birdie bounced, the club is not exactly as it was on its owner-given Eagle").toEqual(before);
      const bounced = await planPanelSeenBy(c.ownerId);
      expect(bounced.alerts.join(" | "), "the panel does not say, as an alert in the ruled words, that the club is still on Eagle").toContain(FIRST_FAILED_ON_EAGLE);
      expect(bounced.text, "a first payment that bounced is shown the renewal's 'update the card'").not.toContain(RENEWAL_FAILED);
      if (endsAs === "canceled") {
        stripeCancels(debit.subscription);
        await stripeSends("customer.subscription.deleted", debit.subscription);
      } else {
        stripeLeavesUnpaid(debit.subscription);
        await stripeSends("customer.subscription.updated", debit.subscription);
      }
      expect(await standing(c), `after Stripe ${endsAs === "canceled" ? "cancelled" : "left unpaid"} a payment that never cleared, the club lost its owner-given Eagle, or was archived, lapsed or had its terms changed`).toEqual(before);
      const sub = await subscriptionRow(c);
      expect(sub?.lapsedAt ?? null, "a club that never paid is recorded as a paid plan that lapsed").toBeNull();
      const panel = await planPanelSeenBy(c.ownerId);
      expect(panel.text, "the panel tells a club that never paid that its subscription ended and its tournaments are read-only").not.toMatch(/subscription ended|kept read-only/i);
      expect(panel.text, "the panel shows the lapsed archive's terms to a club that never had a paid plan").not.toContain(LAPSED_ARCHIVE_TERMS);
      if (endsAs === "unpaid") {
        expect(panel.alerts.join(" | "), "unpaid at Stripe, its bill still open: the panel does not say the club is still on Eagle and where to pay").toContain(FIRST_FAILED_ON_EAGLE);
      }
    });
  }

  it("M4c (CONTROL, its plan; the return line is HC10c's): the payment for Birdie clears, and Birdie replaces the owner-given Eagle", async () => {
    const { c, debit } = await givenEagleThenPays("m4c");
    debitClears(debit.subscription);
    await stripeSends("invoice.paid", debit.invoice);
    expect(await planOf(c), "the club paid for Birdie and the payment cleared, but it is not on Birdie: a gift must not stop a club paying").toBe("society");
    expect(await subscriptionRow(c)).toMatchObject({ status: "active", providerSubscriptionId: debit.subscription });
    const back = await planPanelSeenBy(c.ownerId, "billing=success");
    expect(back.text, "back from Stripe with the paid plan on, the panel does not say, in the ruled words, that Birdie is on").toContain(PLAN_IS_ON);
    expect(back.text, "the panel names the owner's gift as the plan the payment put on").not.toContain("Your Eagle plan is on");
  });

  it("M4d (RED ON MAIN): with the owner's master switch OFF, a grandfathered club on Par, its payment for Birdie clearing, is not told of limits it is not held to, and its eleventh entry is let in", async () => {
    // The switch is a shared row: set off here, so the case does not depend on what the database last held.
    await withMasterSwitch(false, async () => {
      const c = await club("m4d");
      await rowBeforeCheckout(c, false);
      await bankDebitOnItsWay(c, "active", true);
      const later = await planPanelSeenBy(c.ownerId);
      expect(later.statuses.join(" | "), "the panel does not say, in the ruled words, that the grandfathered club stays on Par while the payment clears").toContain(ON_ITS_WAY_NOT_HELD);
      expect(later.statuses.join(" | "), "a grandfathered club, the master switch off, is told Par's limits apply, though nothing holds it to them").not.toMatch(/limits apply/i);
      expect((await subscriptionRow(c))?.planTermsApply, "a payment still clearing put a grandfathered club on Par's published terms").toBe(false);
      // The words and the gate agree: not held, so Par's field of ten keeps nobody out.
      expect(await eleventhEnters(c), "the panel says the club is not held to Par's limits, but its eleventh entry was kept out of the field").toEqual({ ok: true, status: "confirmed", confirmed: 11 });
    });
  });

  it("M4e (RED ON MAIN): with the owner's master switch ON, the same grandfathered club IS held to Par's limits: it is told so in full, and its eleventh entry is waitlisted", async () => {
    await withMasterSwitch(true, async () => {
      const c = await club("m4e");
      await rowBeforeCheckout(c, false);
      await bankDebitOnItsWay(c, "active", true);
      const later = await planPanelSeenBy(c.ownerId);
      expect(later.statuses.join(" | "), "the master switch holds the grandfathered club to Par's limits, but the panel does not say, in the ruled words, that it stays on Par and Par's limits apply").toContain(ON_ITS_WAY);
      expect((await subscriptionRow(c))?.planTermsApply, "the master switch, or a payment still clearing, put a grandfathered club on Par's published terms").toBe(false);
      // The control that the words and the refusal agree: held, so the eleventh is not given a place past Par's ten.
      expect(await eleventhEnters(c), "the panel says Par's limits apply, but the eleventh entry was given a place in a field of ten").toEqual({ ok: true, status: "waitlisted", confirmed: 10 });
    });
  });
});

/*
 * ONE PAYMENT PAGE AT A TIME, AND DELETE CLUB WITH A PAGE STILL OPEN (the combined billing change, 23 Dec;
 * design-1891-1827-join, rows J13 to J18, written before the build). Through the real doors on the stand-in:
 * the club's own row is asked first and a club that already subscribes is sent to Manage billing; a second
 * press closes the first press's page; and Delete club closes the club's open payment pages before it asks
 * Stripe what it holds, so no page is left that could be paid for a club that is gone.
 */
describe("one payment page at a time, and Delete club with a payment page still open", () => {
  /** Said by Pay's check of the club's own row, where Manage billing is on screen. */
  const ALREADY_SUBSCRIBED_WORDS = "This club already has a subscription — use Manage billing to change it.";
  /** Delete club, when Stripe could not be asked (or a page would not close). */
  const COULD_NOT_ASK = "Couldn't check with Stripe whether this club has a payment there, so nothing was deleted. Try again in a moment.";
  /** Delete club, when Stripe holds a payment for the club. */
  const STILL_AT_STRIPE =
    "This club has a paid plan running, or a first payment for one at Stripe. Cancel it in Manage billing first; once it has ended, the club can be deleted.";
  const plainly = (said: string) => said.replace(/[\u2018\u2019]/g, "'");
  const pagesOf = (customer: unknown) => rows("checkout.session", (s) => s.customer === customer);
  /** The club and every row of it this file makes: the club, its tournament, its staff and its billing row. */
  const everythingOf = async (c: Club) => ({
    club: await prisma.organization.count({ where: { id: c.orgId } }),
    events: await prisma.event.count({ where: { organizationId: c.orgId } }),
    staff: await prisma.organizationMember.count({ where: { organizationId: c.orgId } }),
    billing: (await subscriptionRow(c))?.providerCustomerId ?? null,
  });

  for (const state of ["active", "past_due", "unpaid"] as const) {
    it(`J13: a club whose own row is ${state === "past_due" ? "past due, having paid before" : state === "unpaid" ? "lapsed, Stripe holding it unpaid" : "active"} presses Pay: told to use Manage billing, and no payment page is made`, async () => {
      const c = await club(`j13-${state}`);
      const at = clubAlreadyPaying(c.orgId, "society");
      if (state !== "active") {
        renewalDebitStarted(at.subscription);
        debitFails(at.subscription);
        if (state === "unpaid") stripeLeavesUnpaid(at.subscription);
      }
      // The row as the webhook writes it.
      await stripeSends("customer.subscription.updated", at.subscription);
      expect((await subscriptionRow(c))?.status, `the fixture: the club's own row is not ${state}`).toBe(state);
      for (const [who, userId] of [["owner", c.ownerId], ["treasurer", c.treasurerId]] as const) {
        const again = await pressPay(userId);
        expect(again.ok, `the ${who} of a club that already subscribes was handed a payment page`).toBe(false);
        expect(refusalOf(again), `the ${who} is not sent to Manage billing in the words of the club's own row`).toBe(ALREADY_SUBSCRIBED_WORDS);
        expect(pagesOf(at.customer), `a payment page was made at Stripe for the ${who}'s refused press`).toEqual([]);
      }
    });
  }

  it("J14: the owner presses Pay, then the treasurer does: the first page can no longer be paid on, the second can, and paid by card the plan arrives with ONE subscription at Stripe", async () => {
    const c = await club("j14");
    const first = pageHandedOut(await pressPay(c.ownerId));
    const second = pageHandedOut(await pressPay(c.treasurerId));
    expect(second.id, "the treasurer was handed the owner's page again").not.toBe(first.id);
    expect(snapshot(first.id).status, "the owner's page is still open beside the treasurer's: paying both is two subscriptions and two charges").toBe("expired");
    expect(() => payOnPage(first.id, "card"), "the owner's page can still be paid on").toThrow(/Nobody can pay/);
    expect(openPages(second.customer).map((p) => p.id), "exactly the treasurer's page is open at Stripe").toEqual([second.id]);
    const paid = payOnPage(second.id, "card");
    await stripeSends("checkout.session.completed", second.id);
    await stripeSends("customer.subscription.created", paid.subscription);
    await stripeSends("invoice.paid", paid.invoice);
    expect(await planOf(c), "the treasurer paid by card, but the club is not on Birdie").toBe("society");
    expect(rows("subscription", (s) => (s.metadata as { organizationId?: string } | null)?.organizationId === c.orgId), "Stripe holds more than one subscription for the club").toHaveLength(1);
  });

  it("J15: Delete club closes a payment page still open: the club is deleted, and that page can no longer be paid on", async () => {
    const c = await club("j15");
    const page = pageHandedOut(await pressPay(c.ownerId));
    const attempt = await ownerDeletes(c);
    expect(snapshot(page.id).status, "the club's payment page is still open after Delete club: it can be paid, and Stripe would bill a club that is gone").toBe("expired");
    expect(attempt, "a club with only an unpaid page open was refused deletion: it would stay undeletable until Stripe closed the page a day later").toEqual({ deleted: true, error: "" });
    expect(await clubStillThere(c)).toBe(false);
    expect(() => payOnPage(page.id, "card"), "the deleted club's page can still be paid on").toThrow(/Nobody can pay/);
  });

  it("J16: Delete club when the open page will not close and still reads open: refused in the could-not-ask words, and the club and all of it are still there", async () => {
    const c = await club("j16");
    const page = pageHandedOut(await pressPay(c.ownerId));
    wontClose.add(page.id);
    try {
      const before = await everythingOf(c);
      expect(before, "the fixture: the club, its tournament, its two staff and its billing row").toEqual({ club: 1, events: 1, staff: 2, billing: page.customer });
      const attempt = await ownerDeletes(c);
      expect(attempt.deleted, "the club was deleted with a payment page that would not close: it can still be paid").toBe(false);
      expect(plainly(attempt.error), "the owner is not told, in Delete club's words, that Stripe could not be asked and nothing was deleted").toBe(COULD_NOT_ASK);
      expect(await everythingOf(c), "part of the club was deleted though the deletion was refused").toEqual(before);
      expect(snapshot(page.id).status, "the fixture: the page still reads open").toBe("open");
    } finally {
      wontClose.delete(page.id);
    }
  });

  const paidAsItCloses = [
    ["Stripe has not made the subscription yet", (id: string) => change(id, { status: "complete", payment_status: "paid" })],
    ["Stripe has made the subscription", (id: string) => void payOnPage(id, "card")],
  ] as const;
  paidAsItCloses.forEach(([variant, pays], i) => {
    it(`J17: Delete club when the page is paid by card in the instant before it is closed, its news not in (${variant}): refused in the still-at-Stripe words, and the club is still there`, async () => {
      const c = await club(`j17-${i + 1}`);
      const page = pageHandedOut(await pressPay(c.ownerId));
      asPageIsClosed.set(page.id, () => pays(page.id));
      try {
        const attempt = await ownerDeletes(c);
        expect(attempt.deleted, "the club was deleted with its payment page paid as it closed: Stripe bills a club that is gone").toBe(false);
        expect(plainly(attempt.error), "the owner is not told, in Delete club's words, that Stripe holds a payment for the club").toBe(STILL_AT_STRIPE);
        expect(await clubStillThere(c)).toBe(true);
        expect(snapshot(page.id).status, "the fixture: the page was paid as Delete club came to close it").toBe("complete");
      } finally {
        asPageIsClosed.delete(page.id);
      }
    });
  });

  it("J17b: the page is paid by card just as Delete club reads the open pages: refused in the still-at-Stripe words, never deleted with a page paid or payable", async () => {
    // Pages are closed FIRST and Stripe asked AFTER: a payment landing while the pages are read is then
    // in what Stripe is asked. Asked first, the answer is already taken, the page is no longer open to
    // close, and the club is deleted with a payment Stripe has taken.
    const c = await club("j17b");
    const page = pageHandedOut(await pressPay(c.ownerId));
    beforeNextOpenPageList(() => {
      if (snapshot(page.id).status === "open") payOnPage(page.id, "card");
    });
    try {
      const attempt = await ownerDeletes(c);
      const left = snapshot(page.id).status;
      expect(
        attempt.deleted && left !== "expired",
        `the club was deleted with its payment page ${left === "complete" ? "paid" : "still payable"}: Stripe bills a club that is gone`,
      ).toBe(false);
      expect(plainly(attempt.error), "the owner is not told, in Delete club's words, that Stripe holds a payment for the club").toBe(STILL_AT_STRIPE);
      expect(await clubStillThere(c)).toBe(true);
      expect(left, "the fixture: the page was paid as Delete club read the open pages").toBe("complete");
    } finally {
      beforeNextOpenPageList(null);
    }
  });

  /*
   * Amendment 1 (the paid-page window): a page already COMPLETE when the open pages are read is never among
   * them, and Stripe's list of subscriptions may not hold its subscription yet. The one answer to "does a
   * payment already stand" reads the club's paid pages too, so Pay and Delete club both see it.
   */
  /** The owner pays on the page by card, and Stripe holds the page complete with no subscription made yet. */
  async function paidPageNoSubscriptionYet(c: Club) {
    const page = pageHandedOut(await pressPay(c.ownerId));
    change(page.id, { status: "complete", payment_status: "paid" });
    expect(rows("subscription", (s) => s.customer === page.customer), "the fixture: Stripe has made no subscription yet").toEqual([]);
    return page;
  }

  it("A1: the owner has paid by card and Stripe has made no subscription yet; the treasurer presses Pay: refused as a payment that has gone through, and no page is made", async () => {
    const c = await club("a1");
    const page = await paidPageNoSubscriptionYet(c);
    const again = await pressPay(c.treasurerId);
    expect(again.ok, "the treasurer was handed a second payment page after the owner's card went through: the club pays twice").toBe(false);
    expect(refusalOf(again), "the treasurer is not told, in the ruled words, that the payment has gone through and the plan appears within a minute").toBe(GONE_THROUGH);
    expect(pagesOf(page.customer).map((p) => p.id), "a payment page was made for the treasurer's refused press").toEqual([page.id]);
  });

  it("A2: the same, and the owner deletes the club: refused in the still-at-Stripe words, and the club is still there", async () => {
    const c = await club("a2");
    await paidPageNoSubscriptionYet(c);
    const attempt = await ownerDeletes(c);
    expect(attempt.deleted, "the club was deleted after its card payment went through: Stripe bills a club that is gone").toBe(false);
    expect(plainly(attempt.error), "the owner is not told, in Delete club's words, that Stripe holds a payment for the club").toBe(STILL_AT_STRIPE);
    expect(await clubStillThere(c)).toBe(true);
  });

  it("J18 (CONTROL): a club that never pressed Pay is deleted with no call to Stripe at all", async () => {
    const c = await club("j18");
    expect(await subscriptionRow(c), "the fixture: the club has no billing row, so no Stripe customer").toBeNull();
    const from = calls.length;
    const attempt = await ownerDeletes(c);
    expect(attempt, "a club that never pressed Pay was refused deletion").toEqual({ deleted: true, error: "" });
    expect(calls.slice(from), "deleting a club with no Stripe customer asked Stripe something").toEqual([]);
  });
});
