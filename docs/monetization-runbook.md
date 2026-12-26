# Monetization runbook — what is built, and how to switch it on

Written 2026-09-23. This records the monetization system shipped over the night
of 2026-09-23 and the exact remaining steps to take money. Nothing here needs a
code change to go live; it needs a payment provider connected and two or three
environment values set.

## The tiers, as built

Priced per **organization** — players are free forever, by rule.

| Tier | Monthly | Annual (2 months free) | Limits | White-label |
|---|---|---|---|---|
| **Free** | $0 | — | 1 active tournament, 1 organizer | no |
| **Society** | $12 | $120 | unlimited tournaments, 3 organizers | no |
| **Club** | $29 | $290 | unlimited tournaments, 10 organizers | yes |

Definitions live in `src/lib/plans.ts` (`PLANS`). The season table, all money
games, the player app and the public board are on every paid tier; the metered
features (SMS, card scan, AI drafting) are built but switched off on all tiers
until there is revenue to cover their per-use carrier/model cost.

## What already works today (no billing needed)

- **Prices are configurable without a deploy.** Set `TOURNEYHQ_PRICING` in
  Vercel, e.g. `{"plans":{"society":{"monthly":9},"club":{"monthly":39}}}`.
  Every surface — landing page, settings panel, schema.org offer, and the owner
  console's MRR — reads the override through `effectivePrice` /
  `effectiveAnnualPrice`. Malformed values fall back to the code default.
- **The owner console** at `/owner`, gated on `OWNER_EMAILS` (comma-separated
  allow-list). Set `OWNER_EMAILS=golferajay@gmail.com` in Vercel to turn it on;
  it 404s for everyone else. It shows organizations, tier mix, projected
  MRR/ARR, onboarding drop-off, live tournaments and newest signups — counts
  only, never player PII.
- **The pricing page and plan panel** show all three tiers and the annual price.
- **Limits are counted and shown honestly** (`limitStatus`), but not enforced —
  see below.

## Enforcement is built and dormant — this is the key point

`src/lib/services/limits.ts` already enforces the plan limits, and the refusal
is already wired into every creation path:

- `refusalFor(orgId, "activeEvents")` — creating a tournament
  (`tournament.ts`), cloning one, and the setup flow.
- `refusalFor(orgId, "staffSeats")` — adding staff (`organization.ts`,
  `join.ts`, `tournament.ts`).
- Casual rounds are deliberately NOT counted (`match-setup.ts`).

`limits.test.ts` pins that these calls exist. The refusal **allows
unconditionally until a payment provider is attached**:

```
enforcementActive(orgId) === true  ⇔  the org's Subscription.provider is non-empty
```

So the tiers begin to bite the moment a subscription row has a `provider` set —
with **no code change**. Until then nothing is refused, which is correct: a
limit with no paid tier to buy is an outage, not a business model.

**CORRECTION (2026-10-21): that rule is no longer the whole of it.** Since 29 September 2026 every
new club's subscription is created with `planTermsApply` true, and `enforcementActive` is true for
it too — so a club created since then IS held to its tier's limits today, provider or not. The
owner's "Enforce these limits" switch (`/owner`) extends the limits to the older clubs as well. In
full: `enforcementActive(orgId)` ⇔ the owner switch is on, OR `planTermsApply`, OR a non-empty
`provider`. At launch the pre-29-September clubs are moved onto the terms (the owner's own
excepted) — Ajay, 2026-10-21.

## To take money — the remaining steps

The app never moves an event's money (hard rule 7). A **subscription** bills for
software, which is a different thing and is fine; it just lives outside the
tournament money code entirely.

1. **Connect a provider through the Vercel Marketplace** (Stripe is the obvious
   one). Do this via the marketplace integration flow rather than hand-wiring an
   SDK, so keys and webhooks are provisioned properly. This is the step that
   needs your account and a few decisions; it is not something to script blind.
2. **Create the products/prices in the provider** to match `PLANS` — Society and
   Club, monthly and annual. Keep the numbers in sync with `TOURNEYHQ_PRICING`
   (or leave `TOURNEYHQ_PRICING` unset and let the code defaults be the truth).
3. **On a completed checkout / subscription webhook, write the org's
   `Subscription` row**: set `plan` to the tier, `provider` to e.g. `"stripe"`,
   `status`, `providerCustomerId`, `providerSubscriptionId`, `currentPeriodEnd`.
   The schema already has every one of these columns. Setting `provider` is what
   flips `enforcementActive` on for that org.
4. **On a failed payment and on a lapse** (built 2026-10-21, decisions A4 and A8;
   `domain/billing.ts`, `domain/club-archive.ts`):
   - `past_due` — Stripe is still retrying the card. The paid plan is KEPT, and
     the club's owners and admins are told to update the card on the console and
     on Club settings → Your plan.
   - `unpaid` (Stripe gave up after its retries) or `canceled` — the club LAPSES.
     It moves to Par for anything it makes from then on, and every tournament it
     held at that moment becomes a READ-ONLY ARCHIVE for 12 months from the end
     date (`Event.archivedAt`, `Subscription.lapsedAt`): viewable and
     exportable, nothing changed or scored, an unfinished one paused. Its
     console is read-only in ONE place (2026-11-09): the layout wraps every
     screen in `ArchiveReadOnly` (`domain/archive-read-only.ts`), which disables
     each control that writes under the banner's one sentence; links, prints
     (the print kit too — `recordPrinted` records nothing in an archive),
     exports, round and flight pickers and Copy last event (it writes only the
     new copy) stay live. The club's own screens stay usable — `/organization`
     (the way out), `/tournaments`, `/guide`, the member list (`/roster`) and
     seasons (`/series`) — with the tournament's own parts on them (its staff,
     money, settings) still locked (`data-this-tournament`); the list is derived
     by its test from the archive sweep's "club" doors. Before the page has
     hydrated only the actions' own refusals cover a press — the backstop. The
     archive is not counted against Par's limits, and Par's 14/15-day sweep
     never touches it. The owners are emailed 30 days and 7 days before it is
     deleted (`sweepArchives`, in the daily cron), and nothing goes until 7 days
     after the second notice.
   - Resubscribing (a new checkout, paying the unpaid invoice, or a paid plan the
     owner sets on `/owner`) lifts the archive at once (`liftArchive`). A late
     Stripe replay of the OLD cancelled subscription is ignored while a new one
     is live.
   - **The Stripe setting** that makes Stripe give up rather than leave a
     subscription past due for ever is in the Stripe dashboard: Settings →
     Billing → Subscriptions and emails → "Manage failed payments" → "If all
     retries for a payment fail" → **Cancel the subscription** (the alternative,
     "Mark the subscription as unpaid", also lapses the club here). Ajay's to set.
   - **A FIRST payment that has not cleared buys nothing** (F-DELAYED-PAY, Golf
     Product Lead's ruling of 22 Dec). With a bank debit Stripe makes the
     subscription `active` while the money is still `processing`, and `past_due`
     when it bounces. `subscriptionWrite` asks whether ANY bill of the
     subscription was ever paid (the webhook reads it with its latest invoice
     expanded and, when that is an unpaid later bill, asks Stripe for a paid one:
     `subscriptionAsItIs`), so a first debit that bounced stays never paid when
     Stripe raises the next month's bill on it. Never paid, the row is status
     `clearing` (on its way) or `first_failed` (bounced, or `unpaid` after a
     first bounce); cancelled before it ever cleared is `canceled` with NO lapse,
     no archive and `planTermsApply` untouched. Such a write leaves the row's plan
     as it was (Par, or a plan the owner gave on /owner, which survives) and marks
     no provider (a grandfathered club keeps its standing). The plan arrives with
     `invoice.paid` or `checkout.session.async_payment_succeeded`. **Read without
     its invoices the webhook fails closed**: it leaves the row alone and logs
     "stripe subscription read without its invoices"; every subscription read in
     `src/` asks for `latest_invoice` (`every-stripe-subscription-read-asks-for-its-invoice.test.ts`).
     A second Pay is refused in the ruled words while a first payment is open,
     asked of Stripe too (`paymentAtStripeFor`), so the seconds before the webhook
     are covered. Stripe's answer reads the club's paid pages as well as its
     subscriptions (`paymentOfPaidPage`), so a page paid moments ago whose
     subscription Stripe's list does not hold yet still counts. The club cannot be
     deleted while one is open, asked of the row (`paidPlanRunning`) and of Stripe
     (`deleteClub`); the club's open payment pages are closed first
     (`paymentAtStripeAfterClosingPages`), so no page is left that could be paid
     for a club that is gone, and a page that will not close refuses the deletion
     as Stripe not answering does. A renewal is unchanged (A4).
     Checkout asks for **cards only** (`payment_method_types: ["card"]`) until
     launch; bank debits come back after it as their own item. Every Stripe call
     gives up after 8 seconds (`STRIPE_TIMEOUT_MS`) and is not retried by the SDK
     (`maxNetworkRetries: 0`; its default would retry a timed-out call twice more).
   - **The live webhook endpoint must be sent** `checkout.session.completed`,
     `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
     `customer.subscription.created`/`updated`/`deleted`, `invoice.paid` and
     `invoice.payment_failed` (`PLAN_EVENTS`). Ajay's to check in the dashboard
     (owner item A of the ruling): a missing one means a club that has paid
     never gets its plan, or a failed payment is never seen.
5. **Add a checkout entry point** — an "Upgrade" button on the plan panel that
   starts the provider's checkout for the chosen tier and billing period. A club
   has ONE payment page open at a time: a new press closes the older page
   (`whyNotThisPage`, `services/billing.ts`). A club Stripe already holds a
   payment for, whose row the webhook has not written yet, is told so in the
   ruled words (`secondPayRefusal`) and is handed no page; once the row is
   written it is sent to Manage billing. A press that is refused, or that
   Stripe does not answer, closes the page it made.

That is the whole of it. The pricing, the tiers, the limits, the enforcement and
the owner-side visibility are done; the provider is the missing wire.

## Environment values to set in Vercel

| Key | Purpose | Needed for |
|---|---|---|
| `OWNER_EMAILS` | owner-console allow-list | the owner console |
| `TOURNEYHQ_PRICING` | price overrides (optional) | changing a price without a deploy |
| `CRON_SECRET` | casual-round expiry sweep | the nightly `/api/cron/expire-rounds` |
| *(provider keys)* | subscription billing | taking money |

## The positioning, in one line

Against Golf Genius's ~$3,000/yr for a club: **$290/yr, simpler, with the money
games and a player app members enjoy — and we never touch your money.** The full
argument and the competitor comparison are in
`docs/monetization-and-tiers-proposal.md`.

## The Plans panel (10 Nov 2026)

Ajay: "just give me control to adjust the plans in owners console." `/owner?tab=plans` is the ONE place every plan figure is adjusted, with no code edit and no deploy:

- **Prices by region.** A region is a named group of countries (ISO codes) with one currency and its own monthly price per paid tier and, optionally, its own months billed for a year. Seeded from the old currencies (United States, United Kingdom, Eurozone, Canada, Australia, New Zealand, South Africa) plus **Rest of world** (USD, always there, holds no countries). A country is in at most one region; the panel refuses a duplicate and says where it already is. A club is quoted by its Organization country; a club with no country is quoted by its currency (the first region that trades in it), else Rest of world. One reader: `planQuote(plan, overrides, country)` in `plans.ts` (country REQUIRED); `effectivePrice`, `effectiveAnnualPrice`, `quoteCurrency` and Checkout all come through it. A row written before regions (`plans.*.monthly` / `byCurrency`) is folded into the default regions on read, so no price moved (`price-regions.test.ts`).
- **Months billed for a year** (default 10): one figure for every region, and an optional figure per region. The FAQ line "two months are free" is worded from it (`yearlyFreeWords`).
- **Limits and the enforce switch** (`OwnerLimits`), unchanged.
- **Event passes and the seasonal plan** (decided 10 Nov, NOT on sale): an editable list of passes (name, price per region, player cap or any field) and one seasonal plan (tier, months, price per region). Defaults live in `plans.ts`. Stored in the `offers` settings row. Nothing outside `/owner` may show them until the owner-only **On sale** switch is on: other surfaces read `publicOffers()`, and `offers-are-not-on-sale.test.ts` sweeps for a page that does not. And the switch itself cannot be turned on while nothing can sell a pass ("not advertised until purchasable"): `OFFERS_CAN_BE_BOUGHT` in `plans.ts` is `false`, `cleanOfferInput` refuses `onSale: true`, and the panel draws the switch shut and says why. The day billing sells a pass, that constant and the switch are the change.
- **Free stays free.** Par and Albatross have no price to set: `saveTierPrices` skips them and `planQuote` never prices them from an override, whatever a stored row holds.
- **What a change reaches.** Every price shown and every NEW Checkout (`checkoutLineItem` builds the line from the same quote). A club already paying keeps the price it signed up at: nothing edits a running Stripe subscription. The Est. MRR on the Overview is worked from today's Rest-of-world dollar prices, not from what each club pays.

The console is four tabs, each at its own address: `?tab=overview` (the numbers), `plans`, `accounts` (the go-live switch and registered interest) and `content` (the demo club and the course catalogue). Every tab sits behind the same owner check, and every action still checks the owner itself.
