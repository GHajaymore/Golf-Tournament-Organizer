import { PLANS, planFor, quoteCountryFor, quoteCurrency, effectivePrice, effectiveAnnualPrice, planBlurb, planTagline, upgradeBenefits, retentionNotice, retentionSummary, LAPSED_ARCHIVE_TERMS, type Plan, type LimitResult, type PricingOverrides } from "@/lib/plans";
import { wholeMoney } from "@/lib/domain/money-format";
import { golfTermsFor, inClubWords, type GolfTerm } from "@/lib/domain/golf-terms";
import type { OrgLimits } from "@/lib/services/limits";
import { Suspense } from "react";
import { PURCHASABLE_PLANS, type PaymentAtStripe } from "@/lib/domain/billing";
import { Icon } from "./Icon";
import { PlanBilling } from "./PlanBilling";

/**
 * What this club is on, what it costs, and what it does not include.
 *
 * The pricing model has been complete in code and invisible on screen since
 * the app had one: no route mentioned PLANS, the landing page said "Start
 * free" twice and priced nothing, and `upgradeBenefits` — the function whose
 * whole job is to list what upgrading buys — was called by nothing at all.
 *
 * Everything here is DERIVED from PLANS rather than written out. A
 * hand-maintained pricing table is a promise that drifts from what the code
 * enforces, and the club only discovers the difference at the moment it is
 * refused something it thought it had bought.
 *
 * The retention line is deliberately the loudest thing on the panel. Free
 * deletes a tournament as it is completed (for a club on the published terms),
 * and that is the one fact a club has to know BEFORE it runs an event rather
 * than after the results are gone.
 */
export function PlanPanel({
  planKey,
  termsApply = false,
  standing,
  overrides,
  currency,
  country,
  locale,
  terms = golfTermsFor("us"),
  billing,
}: {
  planKey: string;
  /**
   * Whether this club is held to the published terms. A club that predates
   * them is grandfathered: nothing of its is deleted, so it is not warned.
   */
  termsApply?: boolean;
  standing?: OrgLimits;
  overrides?: PricingOverrides;
  /** The club's golf words — the staff line says organizer or organiser. */
  terms?: Record<GolfTerm, string>;
  /** The club's own currency. Quoted in it where a plan has a price there, else USD. */
  currency?: string;
  /** The club's country, which decides its region and so its prices; a club without one is quoted by its currency, else Rest of world. */
  country: string;
  /** The club's locale, which decides how the number is written. */
  locale?: string;
  /** Online billing, when Stripe is configured. Absent or disabled: no buy buttons. */
  billing?: {
    enabled: boolean;
    hasSubscription: boolean;
    pastDue: boolean;
    canEdit: boolean;
    /** A lapsed paid plan's read-only archive (`clubArchiveSummary`), with its days already worded. */
    archive?: { lapsed: string; until: string; tournaments: number } | null;
    /** Stripe gave up on the card but the subscription is still there: paying it carries on. */
    unpaid?: boolean;
    /** A FIRST payment that has not cleared (`firstPaymentOnRow`): the club stays on its plan until it does. */
    firstPayment?: PaymentAtStripe | null;
    /**
     * The row's subscription is in a paying status, so its plan is one a payment that CLEARED put on,
     * not merely one on the row (an owner-given plan beside a first payment still clearing, M4).
     */
    paying?: boolean;
    discountCode?: string;
    discountNote?: { ok: boolean; text: string };
  };
}) {
  const current = planFor(planKey);
  const ov: PricingOverrides = overrides ?? { plans: {} };
  const quoteCountry = quoteCountryFor(ov, { country, currency });
  const quoteIn = quoteCurrency(ov, quoteCountry);
  const price = (amount: number) => wholeMoney(amount, quoteIn, locale);
  // In the club's golf: "up to ten organisers", "the honours board".
  const benefits = upgradeBenefits(planKey).map((b) => inClubWords(b, terms));
  const retention = retentionNotice(planKey, termsApply);

  /**
   * WHERE THIS CLUB ACTUALLY STANDS — the half this panel described and never
   * showed.
   *
   * `limitStatus` has existed since limits were written, with a comment
   * promising it "always reports where an organization stands so the UI can
   * say so honestly", and until 2026-09-18 NOTHING CALLED IT. So a club on one
   * tournament at a time learned that by being refused the second one, which
   * is the moment it is least useful and most annoying.
   *
   * WHAT IT SAYS DEPENDS ON WHETHER LIMITS BITE. Refusals only happen once a
   * payment provider is attached (`enforcementActive`), and telling a club
   * "1 of 1 — you are at your limit" while the app would happily let it create
   * another is the kind of small lie that makes everything else on the screen
   * suspect. So the usage is shown either way, and the CONSEQUENCE is only
   * claimed when it is real.
   */
  const usage = (row: LimitResult, one: string, many: string) => {
    if (row.limit === null) return `${row.current} ${row.current === 1 ? one : many} · no limit`;
    /**
     * PAST THE ALLOWANCE, WHICH "X of Y" CANNOT SAY.
     *
     * Read off the seeded club on 2026-09-22: **"9 of 1 tournament running"**.
     * Every figure correct and the sentence unreadable — it parses as a typo
     * rather than as a club nine over what it pays for, and the noun is
     * singular because the pluralisation follows the LIMIT, which is the one
     * number in the phrase that is not being counted.
     *
     * This is not an edge case, it is the ordinary path. Limits do not bite
     * until a payment provider is attached (`enforced`, below), so nothing
     * stops a club exceeding one — which means every free-plan club that opens
     * a SECOND tournament reads "2 of 1 tournament running" today.
     *
     * Stated as two plain facts instead, and deliberately claiming no
     * consequence: whether anything is actually refused is `enforced`'s
     * question and is answered separately below, for the reason in the note
     * above. "Your plan includes one and you are running nine" is true whether
     * or not the tenth would be blocked.
     */
    if (row.current > row.limit) {
      return `${row.current} ${row.current === 1 ? one : many} · plan includes ${row.limit}`;
    }
    return `${row.current} of ${row.limit} ${row.limit === 1 ? one : many}`;
  };

  const limitLine = (p: Plan) => {
    // The field first: it is the headline difference between the tiers, and
    // the line left it out entirely (2026-09-29).
    const field = p.limits.playersPerEvent === null ? "Any size of field" : `Up to ${p.limits.playersPerEvent} players`;
    const events = p.limits.activeEvents === null ? "unlimited tournaments" : `${p.limits.activeEvents} tournament at a time`;
    const seats = p.limits.staffSeats === null ? `unlimited ${terms.organizers}` : `${p.limits.staffSeats} ${p.limits.staffSeats === 1 ? terms.organizer : terms.organizers}`;
    const keep = retentionSummary(p);
    return `${field} · ${events} · ${seats} · ${keep}`;
  };

  return (
    <div className="card elev-sm" style={{ gap: 14 }}>
      {/* WHAT YOU ARE ON, IN ONE LINE, with the four tiers behind "Compare
          plans" (Ajay, 2026-10-06). The panel showed every tier's card and the
          whole upgrade list on every visit — a comparison a club needs when it
          is deciding, not each time it opens its settings. */}
      <div>
        <span className="card-title" style={{ fontSize: 15 }}>Your plan</span>
        {/* "You're on Birdie, $49 a month" — worded as a fact, never in the
            "Birdie · $49/mo" shape of a buy button beside it, which would
            offer a paying club the plan it already has. */}
        <p style={{ fontSize: 14, margin: "4px 0 0" }}>
          You&rsquo;re on <span style={{ fontFamily: "var(--font-heading)", fontWeight: 600 }}>{current.name}</span>
          {current.contactOnly
            ? "."
            : effectivePrice(current, ov, quoteCountry) === 0
              ? ", free."
              : `, ${price(effectivePrice(current, ov, quoteCountry))} a month.`}
        </p>
        <p className="text-muted" style={{ fontSize: 13, margin: "2px 0 0", lineHeight: 1.5 }}>
          {limitLine(current)}
        </p>
      </div>

      {/* The retention warning, before anything else. A club that reads one
          line on this panel has to read this one: it is the only setting here
          that destroys work, and it does it silently two days later. */}
      {retention && (
        <div
          style={{
            padding: "10px 12px",
            borderRadius: "var(--radius-md)",
            background: "var(--color-danger-bg)",
            boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--color-danger) 32%, transparent)",
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--color-danger)" }}>
            <Icon name="clock-countdown" /> Deleted when completed
          </span>
          <p style={{ fontSize: 13, margin: "4px 0 0", lineHeight: 1.55 }}>{retention}</p>
          {billing?.archive && (
            <p style={{ fontSize: 13, margin: "6px 0 0", lineHeight: 1.55 }}>{LAPSED_ARCHIVE_TERMS}</p>
          )}
        </div>
      )}

      {/* Where this club stands, before the two plans it could be on. A club
          reading this panel is usually asking one of two questions — "what am
          I paying for" and "am I near the edge of it" — and only the first had
          an answer here. */}
      {standing && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 14,
            padding: "10px 12px",
            borderRadius: "var(--radius-md)",
            background: "color-mix(in srgb, var(--color-text) 4%, transparent)",
          }}
        >
          <span style={{ fontSize: 13 }}>
            <Icon name="cards" /> {usage(standing.activeEvents, "tournament running", "tournaments running")}
          </span>
          <span style={{ fontSize: 13 }}>
            <Icon name="users-three" /> {usage(standing.staffSeats, terms.organizer, terms.organizers)}
          </span>
          {/* Only claimed when it is true. `enforced` is `enforcementActive`: true
              for a club created since 29 September 2026 (its terms hold it), for
              one with a payment provider, or for every club once the owner
              switches enforcement on — and false otherwise, when nothing is
              refused. Saying otherwise would be a small lie on the one panel
              whose whole job is to be straight about what a club has bought. */}
          {standing.enforced && !standing.activeEvents.allowed && (
            <span style={{ fontSize: 13, color: "var(--color-danger)" }}>
              <Icon name="warning-circle" /> Another tournament needs a bigger plan.
            </span>
          )}
          {standing.enforced && !standing.staffSeats.allowed && (
            <span style={{ fontSize: 13, color: "var(--color-danger)" }}>
              <Icon name="warning-circle" /> Another {terms.organizer} needs a bigger plan.
            </span>
          )}
        </div>
      )}

      {benefits.length > 0 && (
        <p style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
          <span style={{ fontWeight: 600 }}>Upgrading adds:</span> {benefits[0]}
          {benefits.length > 1 && <span className="text-muted"> And {benefits.length - 1} more.</span>}
        </p>
      )}

      {/* BUYING A PLAN (2026-10-02). This is the club paying TourneyHQ for the
          software — not golf money, which the app still never moves. With
          billing switched on the buttons open Stripe's own hosted pages; with
          it off, the panel says what it always said. */}
      {billing?.enabled ? (
        <Suspense fallback={null}>
          {/* While a first payment clears the club stays on the plan it is on, and the limits clause asks
              the one question the 11th entry's refusal asks (`standing.enforced`, never the terms alone).
              The page always hands `standing`; drawn without it, the stricter claim is made. The return
              line names a plan only when a payment that cleared put it on (`paying`, M4). */}
          <PlanBilling
            offers={PURCHASABLE_PLANS.filter((k) => k !== current.key).flatMap((k) => {
              const p = PLANS[k];
              return [
                { plan: k, interval: "year" as const, label: `${p.name} · ${price(effectiveAnnualPrice(p, ov, quoteCountry))}/yr` },
                { plan: k, interval: "month" as const, label: `${p.name} · ${price(effectivePrice(p, ov, quoteCountry))}/mo` },
              ];
            })}
            hasSubscription={billing.hasSubscription}
            pastDue={billing.pastDue}
            canEdit={billing.canEdit}
            archive={billing.archive ?? undefined}
            unpaid={billing.unpaid}
            firstPayment={
              billing.firstPayment ? { ...billing.firstPayment, current: current.key, enforced: standing?.enforced ?? true } : null
            }
            planOn={billing.hasSubscription && billing.paying && current.key !== "free" ? current.key : null}
            discountCode={billing.discountCode}
            discountNote={billing.discountNote}
          />
        </Suspense>
      ) : (
        <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.55 }}>
          Changing plan is arranged with us directly — nothing is charged through the app.
        </p>
      )}

      <details>
        <summary
          className="touch-target"
          style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 14, fontWeight: 600, color: "var(--color-accent-200)" }}
        >
          Compare plans
        </summary>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10, marginTop: 8 }}>
        {(Object.values(PLANS) as Plan[]).map((p) => {
          const mine = p.key === current.key;
          return (
            <div
              key={p.key}
              style={{
                padding: "11px 13px",
                borderRadius: "var(--radius-md)",
                minWidth: 0,
                background: mine
                  ? "color-mix(in srgb, var(--color-accent) 10%, transparent)"
                  : "color-mix(in srgb, var(--color-text) 4%, transparent)",
                boxShadow: mine
                  ? "inset 0 0 0 1px color-mix(in srgb, var(--color-accent) 34%, transparent)"
                  : "inset 0 0 0 1px color-mix(in srgb, var(--color-text) 10%, transparent)",
              }}
            >
              <div style={{ display: "flex", alignItems: "baseline", gap: 7, flexWrap: "wrap" }}>
                <span style={{ fontFamily: "var(--font-heading)", fontSize: 14, fontWeight: 600 }}>{p.name}</span>
                <span style={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
                  {/* The configurable price, never `priceMonthly` raw — see
                      `effectivePrice`, so an override reaches this panel, the
                      landing page and the schema.org offer as one number. The
                      annual figure is derived (two months free) and follows the
                      same override. In the club's currency when a plan has a
                      set price there, never a converted one. */}
                  {p.contactOnly
                    ? "Let's talk"
                    : effectivePrice(p, ov, quoteCountry) === 0
                      ? "Free"
                      : `${price(effectivePrice(p, ov, quoteCountry))}/mo · ${price(effectiveAnnualPrice(p, ov, quoteCountry))}/yr`}
                </span>
                {mine && (
                  <span className="tag" style={{ fontSize: 13 }}>You are here</span>
                )}
              </div>
              <p style={{ fontSize: 13, fontWeight: 500, margin: "2px 0 0" }}>{planTagline(p, terms)}</p>
              <p className="text-muted" style={{ fontSize: 13, margin: "3px 0 0", lineHeight: 1.5 }}>
                {planBlurb(p, terms)}
              </p>
              <p className="text-muted" style={{ fontSize: 13, margin: "5px 0 0", lineHeight: 1.5 }}>
                {limitLine(p)}
              </p>
            </div>
          );
        })}
      </div>

      {benefits.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>What upgrading would add</span>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 13, lineHeight: 1.7 }}>
            {benefits.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      )}
      </details>
    </div>
  );
}
