/**
 * Subscription plans.
 *
 * Definitions live in code rather than the database on purpose: what a tier
 * includes changes far more often than a schema should, and adjusting a limit
 * or a price shouldn't mean a migration and a backfill across live tenants.
 * Only the plan key is stored (Subscription.plan).
 *
 * A deliberate constraint runs through these limits: **a player never PAYS.**
 * The limits are the ORGANIZER's — seats, tournaments, and (from 2026-09-25,
 * Ajay's call) the SIZE of the field a tier may run. Capping the free tier's
 * field at ten is what keeps a hobbyist's fourball free while a club's
 * member-guest upgrades — the way Golf Genius prices its own bands, and without
 * a single golfer ever paying to enter their own scores. The paid tiers open
 * the field back up; the top tier removes the cap entirely. This reverses an
 * earlier "never cap the field" rule on purpose: the field size is the clearest
 * value metric a buyer understands, and it does the anti-abuse work that four
 * separate feature walls did before.
 *
 * These ARE enforced, through `limitCheck` below and `services/limits.ts` — but
 * only when the owner turns enforcement on from the console (`enforce`, default
 * OFF), so an organization that predates billing is never locked out of a
 * tournament it already runs. The numbers themselves are owner-configurable too
 * (`effectiveLimit`), the same way prices are; the values here are defaults.
 */

/**
 * FOUR TIERS (Ajay, 2026-09-29), named as scores that get rarer as they climb:
 * Par, Birdie, Eagle, Albatross. The KEYS are older than the names and are
 * what `Subscription.plan` stores, so they never change with a rename —
 * `society` is Birdie and `enterprise` is Albatross.
 */
import { ARCHIVE_MONTHS } from "./domain/club-archive";
import { countryCode } from "./domain/country";
import { inClubWords, type GolfWords } from "./domain/golf-terms";

export type PlanKey = "free" | "society" | "club" | "enterprise";

export interface Plan {
  key: PlanKey;
  name: string;
  /**
   * Who the tier is for, in a few words — said under the name wherever a plan
   * is offered, so a golf name never leaves somebody guessing which is theirs.
   */
  tagline: string;
  /** Short line for pricing/upgrade surfaces. */
  blurb: string;
  /**
   * No published price: the tier is scoped with each customer ("Let's talk").
   * `priceMonthly` is then 0 and must NEVER be shown as "Free" — every price
   * reader checks this first.
   */
  contactOnly?: boolean;
  /** Monthly price in whole currency units. 0 = free. Display only for now. */
  priceMonthly: number;
  /**
   * The monthly price in every other `PLAN_CURRENCIES` entry, in whole units.
   *
   * SET, NOT CONVERTED (Ajay, 2026-09-27). A converted price is a number
   * nobody chose: £38.61 this week and £39.20 next, moving with the exchange
   * rate on a page a stranger reads. These are the prices a club in that
   * country is quoted. USD stays `priceMonthly`, so nothing existing moves.
   */
  localMonthly: Record<Exclude<PlanCurrency, "USD">, number>;
  limits: {
    /** Tournaments that may be active (not completed) at once. null = unlimited. A knockout or league running over weeks is not counted (`runsOverWeeks`). */
    activeEvents: number | null;
    /** Organization staff seats — organizers and assistants. null = unlimited. */
    staffSeats: number | null;
    /** Max players in one tournament's FIELD, or null for no cap. The free and
     *  entry tiers cap this; the top tier does not — see the file-level note. */
    playersPerEvent: number | null;
  };
  /**
   * How long a finished tournament's data is kept, in hours. Null keeps it;
   * zero deletes it as it is completed (`wipesOnClose`, new clubs only).
   *
   * This is the free tier's real cost, and it is the kind of term that has to
   * be stated before someone runs an event rather than discovered afterwards:
   * a club that loses its member-guest results the next morning was not warned
   * enough. Every surface that offers the free plan says this in plain words.
   */
  retentionHours: number | null;
  features: {
    /**
     * Whether the club's branding fully replaces TourneyHQ's.
     *
     * Off, a club logo still shows everywhere, with a small "Powered by
     * TourneyHQ" line kept alongside it. That attribution is the distribution
     * channel: players see it in a member-guest and go on to run their own
     * event. Removing it is the kind of thing clubs pay for, which is why it
     * sits on the paid tier rather than being given away.
     */
    whiteLabel: boolean;

    /**
     * The club's own look on what players, spectators and recipients see: its
     * logo, its colour and its name. Off on Par (Ajay, 6 Dec 2026: "there should
     * not be any club branding for the par membership"). Removing a logo or
     * renaming the club is never refused, and a stored logo is KEPT while it is
     * hidden: it comes back on upgrade. A club that predates the terms keeps
     * it (`GRANDFATHERED_FEATURES`).
     *
     * Read in ONE place, `clubLook` (`domain/club-look.ts`), and at the two
     * doors that save a logo or a colour. `whiteLabel` is subordinate to it: a
     * club whose look may not show cannot be white-labelled.
     */
    clubBranding: boolean;

    /**
     * The season table ACROSS SEPARATE TOURNAMENTS — the `/series` order of
     * merit, gated in `seriesTable` and nowhere else.
     *
     * It was written as "where the teams stand after N weeks of one league",
     * and that is NOT what it gates: a league run as one tournament keeps its
     * own week-by-week table (`LeagueSection`, the week sheet) on every plan.
     * Whether that should be paid too is a pricing question for Ajay, raised
     * 2026-09-29; until he answers, the copy sells only what is gated.
     *
     * Unlike the three below it costs nothing per use — it is arithmetic over
     * rounds already computed, with no carrier or model bill behind it. So it
     * is ON for the paid tier today rather than dark pending revenue.
     */
    seasonStandings: boolean;

    /**
     * Everything below costs real money *per use* rather than per tenant.
     *
     * The rest of this product is priced on capacity — seats, tournaments,
     * how long data is kept — where one more club costs essentially nothing
     * to serve. These three do not work that way: each is a per-message or
     * per-call charge from a carrier or a model provider that scales with how
     * much a club actually uses it. A free tier that included them would lose
     * money in proportion to how much people liked them, which is the worst
     * possible shape for a free tier.
     *
     * They are built, tested, and switched off — not stubbed. When there is
     * revenue to cover them, these flip to `true` on the paid plan and nothing
     * else has to change.
     */

    /** Sending an organizer broadcast as a text as well as in the app. */
    sms: boolean;

    /** Reading a photographed scorecard into proposed scores. */
    cardScan: boolean;

    /** AjAi: drafted commentary, invitations, and setup suggestions. The flag
     *  keeps the neutral name; the label people read is the brand. */
    aiAssist: boolean;

    /**
     * ON FOR EVERYBODY, AND HERE ON PURPOSE.
     *
     * Ajay, 2026-09-18: "while building please start gating the features we
     * need to provide per tiers. And make it dynamic." The tiers themselves are
     * not decided — three to five of them, priced, once the app is ready — so
     * switching anything OFF today would be choosing a ladder by accident.
     *
     * What the gate buys is that the choosing is later a DATA change: the day a
     * tier says no, one boolean in this file says it, with nothing to wire and
     * no screen still showing what the response withheld.
     *
     * ONE KEY PER PR, AND ONLY WHEN IT IS WIRED. Five were added here at once
     * and `no-dead-feature-keys.test.ts` refused four of them on the spot:
     * declared on every plan, read by nothing, indistinguishable from a working
     * gate when read from this file or from a pricing page generated off it.
     * That is the `seasonPlay` lesson — a flag in `org-profile.ts` that gated
     * nothing for as long as it existed and was found only because somebody
     * tried to advertise it. It was deleted on 2026-09-20; the record of what
     * it meant is kept in the prose on `ledger` there. The remaining four (the public board, flights, the roster,
     * the course library) come back one at a time, each with the sink that
     * refuses and the test that proves it.
     */

    /** The honours board — who won what, kept beyond the tournaments. */
    honours: boolean;

    /**
     * The public leaderboard link: `/live/<token>`, readable without signing in.
     *
     * Gated in `live-board.ts` where the board is BUILT, so a tier that does
     * not include it withholds the rows rather than the page — and the refusal
     * is the 404 that screen already gives for an unpublished board, which
     * tells a stranger nothing about whether the tournament exists.
     */
    publicBoard: boolean;
  };
  /**
   * WHAT THIS PLAN INCLUDES THAT NO PLAN GATES (2026-10-24) — the front door's
   * "On every plan" list is read from here (`onEveryPlan`), never typed on the
   * page, so the page cannot promise on every plan what one plan lacks.
   *
   * These are TERMS, not gates: nothing reads them to refuse anybody, because
   * nothing refuses them today. That is the difference from `features`, whose
   * every key has a sink (`no-dead-feature-keys.test.ts`). The day a tier is to
   * go without one, its gate is built first and the key moves to `features`;
   * `on-every-plan.test.ts` refuses a `false` here until then, so this list can
   * only ever say what is true of every plan.
   */
  includes: Record<IncludedKey, boolean>;
}

/** The terms every plan carries today — see `Plan.includes`. */
export type IncludedKey = "everyFormat" | "roundCodes" | "offlineCards" | "voiceScoring" | "sideGames" | "playersPayNothing";

const ON_EVERY_PLAN_TODAY: Record<IncludedKey, boolean> = {
  everyFormat: true,
  roundCodes: true,
  offlineCards: true,
  voiceScoring: true,
  sideGames: true,
  // "A player never PAYS" (this file's header): no plan charges a player anything.
  playersPayNothing: true,
};

/**
 * What the front door's "On every plan" list says for each key — a term above,
 * or a feature every plan has. In US English; the edition swaps the rest.
 */
const EVERY_PLAN_WORDS: Record<IncludedKey | FeatureKey, string> = {
  publicBoard: "A live board anyone can watch by link",
  everyFormat: "Every format, each scored by its own rules",
  roundCodes: "Round codes: players need no account and no app",
  offlineCards: "Cards that keep saving without signal",
  voiceScoring: "Scores by voice, hole by hole or the whole card",
  sideGames: "Skins, side games and the settle-up, worked out",
  playersPayNothing: "Nothing for a player to pay, ever",
  whiteLabel: "Your club's branding in place of ours",
  clubBranding: "Your club's name, logo and colours",
  seasonStandings: "A season table across events",
  sms: "Text alerts",
  cardScan: "Reading a photographed card",
  aiAssist: "Drafted commentary",
  // Not the country's word ("honors board" / "honours board"): this file types none (country-words.test.ts).
  honours: "A board of every past champion",
};

/**
 * Birdie's field, in one place: the limit and the sentence that states it both
 * read this (Ajay, 10 Nov 2026: 64, up from 50; price unchanged).
 *
 * Event passes and a seasonal plan are decided (10 Nov), not sold until
 * billing ships, so none appears on any screen, page, email or help topic.
 */
const BIRDIE_FIELD = 64;

export const PLANS: Record<PlanKey, Plan> = {
  free: {
    key: "free",
    name: "Par",
    tagline: "Casual rounds and one-off events",
    blurb: "For a golfer running a casual round or a one-off, up to ten players.",
    priceMonthly: 0,
    localMonthly: { GBP: 0, EUR: 0, CAD: 0, AUD: 0, NZD: 0, ZAR: 0 },
    limits: {
      activeEvents: 1,
      staffSeats: 1,
      // A fourball, a small skins game — a hobbyist's field. A club's outing
      // outgrows this in its first event, which is the point.
      playersPerEvent: 10,
    },
    // ZERO: gone the moment the tournament is marked Completed (Ajay,
    // 2026-09-29), for clubs held to the terms — see `wipesOnClose`. It was
    // 48 hours, which nothing ever enforced.
    retentionHours: 0,
    // Honours OFF from 2026-09-29 (Ajay): a Par tournament is deleted when it
    // completes, so its honours board could only ever be empty. Clubs that
    // predate the terms keep it — see `GRANDFATHERED_FEATURES`.
    features: { whiteLabel: false, clubBranding: false, seasonStandings: false, sms: false, cardScan: false, aiAssist: false, honours: false, publicBoard: true },
    includes: { ...ON_EVERY_PLAN_TODAY },
  },
  society: {
    key: "society",
    name: "Birdie",
    // IN THE READER'S GOLF (2026-10-24): "Leagues and golf groups" to a US
    // club, "Leagues and societies" to a British one. The token is filled by
    // `planTagline` / `planBlurb` with the club's words, or the landing
    // edition's. Until that day this said "societies" to every US club.
    tagline: "Leagues and {golfGroups}",
    blurb: `For a league or {golfGroup} running a full season — unlimited events, up to ${BIRDIE_FIELD} a field.`,
    // The growth-engine rung between Free and Club — see the monetization
    // proposal. Priced here as the default; the number is configurable through
    // `effectivePrice` without a code edit, which is why $12 is a starting
    // point rather than a commitment.
    priceMonthly: 49,
    localMonthly: { GBP: 39, EUR: 45, CAD: 65, AUD: 75, NZD: 79, ZAR: 899 },
    limits: {
      // Unlimited tournaments and a season table are the point: a society runs
      // many events across a year, which is exactly the recurring customer a
      // subscription is for.
      activeEvents: null,
      // A society runs on a few organizers; ten committee seats and full
      // branding are what a CLUB (Eagle) pays the extra for.
      staffSeats: 3,
      // A society outing / league night. A full club championship field is
      // bigger, which is where Eagle comes in. Ajay, 10 Nov 2026: 64 (was 50),
      // price unchanged.
      playersPerEvent: BIRDIE_FIELD,
    },
    retentionHours: null,
    // Season table ON (it costs nothing per use and is the league product).
    // White-label OFF — and on Eagle too: only Albatross hides TourneyHQ's
    // name and logo (Ajay, 6 Dec 2026). The metered three stay dark here
    // as everywhere, switched off by cost until revenue covers them.
    features: { whiteLabel: false, clubBranding: true, seasonStandings: true, sms: false, cardScan: false, aiAssist: false, honours: true, publicBoard: true },
    includes: { ...ON_EVERY_PLAN_TODAY },
  },
  club: {
    key: "club",
    name: "Eagle",
    tagline: "Golf clubs",
    // No "WHS posting" (2026-09-27): it was printed on the public landing,
    // where "WHS" is not said (page.tsx, the handicap copy), and it was not
    // true — GHIN posting is a deliberate stub (integrations/ghin.ts).
    blurb: "For a golf club — every competition, and any size of field.",
    // $175/mo, billing $1,750/yr at the ten-month annual. Owner-adjustable.
    // NB (2026-09-25): an earlier note here claimed this was "~50% of Golf
    // Genius's ~$3,500/yr". That is FALSE and was removed — verified public
    // figures put Golf Genius nearer $1,300/yr plus a $200–500 setup fee, so
    // Club is not categorically cheaper. The price story stands on the setup
    // fee we don't charge and the free tier they don't have, never on "half
    // the price". See docs/handoff-2026-09-25.md.
    priceMonthly: 175,
    localMonthly: { GBP: 139, EUR: 159, CAD: 239, AUD: 269, NZD: 289, ZAR: 3199 },
    limits: {
      activeEvents: null,
      staffSeats: 10,
      // The top tier, so no cap: a club championship, a big open, a corporate
      // day. Field size is the ladder below this; here it ends.
      playersPerEvent: null,
    },
    retentionHours: null,
    // The metered three are dark on BOTH tiers today. They are switched off by
    // cost, not by tier: until subscription revenue exists to cover the
    // carrier and model bills, nobody gets them — a paid club included.
    // Flipping them here is the whole of turning them on, and the upgrade
    // copy already lists them (see METERED_FEATURES below), so the promise and
    // the switch move together.
    // White-label is OFF on Eagle: only Albatross may hide the TourneyHQ name
    // and logo (Ajay, 6 Dec 2026, "Yes, only Albatross").
    features: { whiteLabel: false, clubBranding: true, seasonStandings: true, sms: false, cardScan: false, aiAssist: false, honours: true, publicBoard: true },
    includes: { ...ON_EVERY_PLAN_TODAY },
  },
  enterprise: {
    key: "enterprise",
    name: "Albatross",
    tagline: "Associations and corporates",
    blurb: "For an association, a multi-venue operator or a corporate golf program — scoped with you.",
    // LET'S TALK, not free: no published price, and every price reader checks
    // `contactOnly` before it would print this 0 as "Free".
    contactOnly: true,
    priceMonthly: 0,
    localMonthly: { GBP: 0, EUR: 0, CAD: 0, AUD: 0, NZD: 0, ZAR: 0 },
    // GATED, NOT BUILT (Ajay, 2026-09-29: "not build/supported yet"). What an
    // Albatross customer gets TODAY is everything Eagle has with no limits at
    // all; the multi-club engine an association actually needs does not exist
    // (see the deferred register). The tier exists so a customer can be put on
    // it and every gate answers for it, not because that engine is sold.
    limits: { activeEvents: null, staffSeats: null, playersPerEvent: null },
    retentionHours: null,
    features: { whiteLabel: true, clubBranding: true, seasonStandings: true, sms: false, cardScan: false, aiAssist: false, honours: true, publicBoard: true },
    includes: { ...ON_EVERY_PLAN_TODAY },
  },
};

/**
 * THE FRONT DOOR'S "ON EVERY PLAN" (2026-10-24): every feature and every term
 * that EVERY plan has, in the words the page prints — worked out from `PLANS`,
 * so a line is on the page exactly while it is true of all four tiers.
 * Features first (they are gates, so a tier can lose one), then the terms.
 */
export function onEveryPlan(plans: Record<PlanKey, Plan> = PLANS): { key: IncludedKey | FeatureKey; label: string }[] {
  const all = Object.values(plans);
  const features = (Object.keys(all[0].features) as FeatureKey[]).filter((k) => all.every((p) => p.features[k] === true));
  const terms = (Object.keys(all[0].includes) as IncludedKey[]).filter((k) => all.every((p) => p.includes[k] === true));
  return [...features, ...terms].map((key) => ({ key, label: EVERY_PLAN_WORDS[key] }));
}

/**
 * A plan's line and blurb in the reader's golf — the only way they are read.
 * `tagline` and `blurb` hold `{golfGroups}`-style tokens (`golf-terms.ts`).
 */
export function planTagline(plan: Pick<Plan, "tagline">, words: GolfWords): string {
  return inClubWords(plan.tagline, words);
}

export function planBlurb(plan: Pick<Plan, "blurb">, words: GolfWords): string {
  return inClubWords(plan.blurb, words);
}

/**
 * The Par terms' two numbers, here rather than in `domain/close-terms.ts`
 * (which re-exports them) because this file's own copy — `retentionNotice` —
 * has to say them, and close-terms already imports this file.
 */
export const PAR_ROUND_WINDOW_DAYS = 7;
export const PAR_LIFESPAN_DAYS = 14;

/** The tiers with a published price, in ladder order — everything a price table shows. */
export const PRICED_PLANS: Plan[] = Object.values(PLANS).filter((p) => !p.contactOnly);

export const DEFAULT_PLAN: PlanKey = "free";

/** The billing currency for subscription prices. This is what the PLATFORM
 *  charges for the software (US-first), NOT a club's own money currency, which
 *  is per club and lives in `currencySymbol`. Quoted on the schema.org offer. */
export const PLAN_CURRENCY = "USD";

/**
 * The currencies a plan has a SET price in. `PLAN_CURRENCY` is the first and
 * the fallback.
 *
 * Deliberately not every code the app can format. A club's money may be in
 * any currency (`money-format.ts`), but a plan may only be quoted where
 * somebody chose a price, so a club in yen is quoted in dollars rather than in
 * a converted figure nobody set.
 */
export const PLAN_CURRENCIES = ["USD", "GBP", "EUR", "CAD", "AUD", "NZD", "ZAR"] as const;
export type PlanCurrency = (typeof PLAN_CURRENCIES)[number];

/**
 * A stored or typed currency as a plan currency: trimmed, upper-cased, and
 * USD for anything without a price point. It never throws: a bad club row
 * must not take a price off the settings screen, and dollars are a price that
 * exists.
 */
export function planCurrency(raw: string | null | undefined): PlanCurrency {
  const code = (raw ?? "").trim().toUpperCase();
  return (PLAN_CURRENCIES as readonly string[]).includes(code) ? (code as PlanCurrency) : PLAN_CURRENCY;
}

/** Resolve a stored plan string, falling back to free for unknown values so a
 *  bad row can never lock someone out of their own tournaments. */
export function planFor(key: string | null | undefined): Plan {
  return PLANS[(key ?? "") as PlanKey] ?? PLANS[DEFAULT_PLAN];
}

/**
 * PRICES ARE CONFIGURABLE WITHOUT A CODE EDIT.
 *
 * The `priceMonthly` in `PLANS` is the DEFAULT — the number the app quotes when
 * nothing overrides it. A price changes more often than anything else about a
 * tier, and changing one should not mean editing this file and shipping a
 * build. So an override layer sits in front of it: today an operator sets the
 * `TOURNEYHQ_PRICING` environment value; when the owner console lands it writes
 * the SAME shape from stored settings, and `effectivePrice` reads it either way
 * — `overrides` is a parameter for exactly that reason.
 *
 * The shape is one JSON object, e.g. `{"plans":{"club":{"monthly":39}}}`.
 * `monthly` is the USD price. A local price is overridden beside it, under
 * `byCurrency`: `{"plans":{"club":{"monthly":175,"byCurrency":{"GBP":129}}}}`.
 * A currency with no price point is ignored like an unknown plan, and so is
 * USD there, because `monthly` already says it and two USD figures would
 * be one too many.
 *
 * IT REFUSES TO THROW, precisely like `featureOverrides` below. A malformed
 * value, a string where a number belongs, a negative price, a plan key nothing
 * knows about — each is ignored and the price falls back to the plan's own
 * default. A typo in a config value must never make the app quote a wrong price
 * or fail to render one, because the price is on a page a stranger reads.
 */
export type LocalPlanCurrency = Exclude<PlanCurrency, "USD">;

export interface PlanPriceOverride {
  /** The USD monthly price. */
  monthly?: number;
  /** Monthly prices in the other plan currencies. */
  byCurrency?: Partial<Record<LocalPlanCurrency, number>>;
}

export interface PricingOverrides {
  plans: Partial<Record<PlanKey, PlanPriceOverride>>;
  /**
   * The months BILLED for a year, for every tier and currency: whole, 1 to 12.
   * Absent means `ANNUAL_MONTHS_CHARGED`. Read only through `annualMonthsCharged`.
   */
  annualMonths?: number;
  /**
   * The owner's regions, once the panel has saved them: authoritative over `plans` above, which is then
   * only what a row written before regions held. Read only through `effectiveRegions`.
   */
  regions?: PriceRegion[];
}

/** A price is a finite, non-negative number. "39", NaN, -1 and true are not. */
function isPrice(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

/** Months billed for a year: a whole number from 1 to 12 (twelve is no discount). */
export function isAnnualMonths(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 12;
}

/** Whether a code is a plan currency OTHER than USD, exactly as written. */
function isLocalPlanCurrency(code: string): code is LocalPlanCurrency {
  return code !== PLAN_CURRENCY && (PLAN_CURRENCIES as readonly string[]).includes(code);
}

export function parsePricingOverrides(stored: string | null | undefined): PricingOverrides {
  const empty: PricingOverrides = { plans: {} };
  const text = (stored ?? "").trim();
  if (!text) return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return empty;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty;
  const rawPlans = (parsed as Record<string, unknown>).plans;
  const plans = rawPlans && typeof rawPlans === "object" && !Array.isArray(rawPlans) ? rawPlans : {};

  const out: PricingOverrides = { plans: {} };
  const months = (parsed as Record<string, unknown>).annualMonths;
  if (isAnnualMonths(months)) out.annualMonths = months;
  for (const [key, value] of Object.entries(plans as Record<string, unknown>)) {
    // A plan key nothing knows about is ignored rather than stored, exactly as
    // `featureOverrides` drops an unknown feature key.
    if (!(key in PLANS)) continue;
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const entry: PlanPriceOverride = {};
    const monthly = (value as Record<string, unknown>).monthly;
    if (isPrice(monthly)) entry.monthly = monthly;

    const byCurrency = (value as Record<string, unknown>).byCurrency;
    if (byCurrency && typeof byCurrency === "object" && !Array.isArray(byCurrency)) {
      const local: Partial<Record<LocalPlanCurrency, number>> = {};
      for (const [code, price] of Object.entries(byCurrency as Record<string, unknown>)) {
        // The code as written, not normalised: a stored key is written by
        // this parser, so "gbp" in the row is somebody's hand edit, and a
        // hand edit that guesses the shape is ignored rather than trusted.
        if (isLocalPlanCurrency(code) && isPrice(price)) local[code] = price;
      }
      if (Object.keys(local).length > 0) entry.byCurrency = local;
    }

    if (entry.monthly !== undefined || entry.byCurrency) out.plans[key as PlanKey] = entry;
  }
  const regions = parseRegions((parsed as Record<string, unknown>).regions);
  if (regions) out.regions = regions;
  return out;
}

export const WORLD_REGION_ID = "world";

const REGION_ID = /^[a-z0-9-]{1,40}$/;

function cleanRegion(raw: unknown): PriceRegion | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.trim().slice(0, 60) : "";
  if (typeof r.id !== "string" || !REGION_ID.test(r.id) || !name) return null;
  const currency = typeof r.currency === "string" ? r.currency.trim().toUpperCase() : "";
  if (!/^[A-Z]{3}$/.test(currency)) return null;
  const countries = Array.isArray(r.countries)
    ? [...new Set(r.countries.filter((c): c is string => typeof c === "string" && /^[A-Za-z]{2}$/.test(c.trim())).map((c) => c.trim().toUpperCase()))]
    : [];
  const monthly: Partial<Record<PlanKey, number>> = {};
  if (r.monthly && typeof r.monthly === "object" && !Array.isArray(r.monthly)) {
    for (const [k, v] of Object.entries(r.monthly as Record<string, unknown>)) if (k in PLANS && isPrice(v)) monthly[k as PlanKey] = v;
  }
  const out: PriceRegion = r.id === WORLD_REGION_ID
    ? { id: r.id, name, countries: [], currency: PLAN_CURRENCY, monthly }
    : { id: r.id, name, countries, currency, monthly };
  if (isAnnualMonths(r.annualMonths)) out.annualMonths = r.annualMonths;
  return out;
}

/** The stored region list, or undefined when there is none worth keeping. A country in two regions stays in the first. */
function parseRegions(raw: unknown): PriceRegion[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seenId = new Set<string>();
  const seenCountry = new Set<string>();
  const out: PriceRegion[] = [];
  for (const item of raw) {
    const region = cleanRegion(item);
    if (!region || seenId.has(region.id)) continue;
    seenId.add(region.id);
    region.countries = region.countries.filter((c) => !seenCountry.has(c));
    region.countries.forEach((c) => seenCountry.add(c));
    out.push(region);
  }
  return out.length > 0 ? out : undefined;
}

/** Overrides from the environment. The owner console will later supply the same
 *  shape from stored settings; pass it to `effectivePrice` directly. */
export function pricingOverrides(): PricingOverrides {
  return parsePricingOverrides(process.env.TOURNEYHQ_PRICING);
}

/**
 * The monthly price to QUOTE for a plan: the override if there is a valid one,
 * else the plan's own default.
 *
 * ONE reader, so the marketing page, the settings panel and the schema.org
 * offer cannot show three different numbers — the drift this codebase keeps
 * finding, and the reason `retentionSummary` and `SEASON_LOCKED` are single
 * sources too. Every screen that shows a price goes through here.
 */
export function effectivePrice(plan: Plan, overrides: PricingOverrides, country: string): number {
  return planQuote(plan, overrides, country).monthly;
}

/**
 * PRICE BY REGION (Ajay, 2026-11-10).
 *
 * A region is a named group of countries with ONE currency and its own prices:
 * a monthly price per tier, optionally its own months-billed-for-a-year. A
 * country is in at most one region; a country in none is in "Rest of world"
 * (`WORLD_REGION_ID`, USD, which always exists and holds no countries of its
 * own). A club is quoted by its country's region.
 *
 * ONE READER: `planQuote` takes the COUNTRY (required) and resolves
 * region -> prices -> currency. A local price was SET, never converted, so a
 * USD price never moves another region's price.
 *
 * The first regions are today's currencies (`DEFAULT_REGIONS`), and a pricing
 * row written before regions existed (`plans.club.monthly` / `byCurrency`) is
 * folded into them on read (`effectiveRegions`) without moving any price.
 */

export interface PriceRegion {
  /** Stable, lower-case, never shown. */
  id: string;
  name: string;
  /** ISO 3166-1 alpha-2, upper case. Empty for Rest of world. */
  countries: string[];
  /** ISO 4217. USD for Rest of world. */
  currency: string;
  /** The owner's monthly prices, whole units. A tier left out quotes this currency's default, if it has one. */
  monthly: Partial<Record<PlanKey, number>>;
  /** Months billed for a year here; absent = the all-regions figure. */
  annualMonths?: number;
}

const EUROZONE = ["AT", "BE", "BG", "HR", "CY", "EE", "FI", "FR", "DE", "GR", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PT", "SK", "SI", "ES"];

/** Today's currencies as regions, plus Rest of world. */
export function defaultRegions(): PriceRegion[] {
  const r = (id: string, name: string, countries: string[], currency: string): PriceRegion => ({ id, name, countries, currency, monthly: {} });
  return [
    r("us", "United States", ["US"], "USD"),
    r("gb", "United Kingdom", ["GB"], "GBP"),
    r("eu", "Eurozone", EUROZONE, "EUR"),
    r("ca", "Canada", ["CA"], "CAD"),
    r("au", "Australia", ["AU"], "AUD"),
    r("nz", "New Zealand", ["NZ"], "NZD"),
    r("za", "South Africa", ["ZA"], "ZAR"),
    r(WORLD_REGION_ID, "Rest of world", [], "USD"),
  ];
}

/** What a tier costs in a currency when nobody has set it: the plan's own default, or undefined (no default there). */
export function defaultMonthly(plan: Plan, currency: string): number | undefined {
  if (currency === PLAN_CURRENCY) return plan.priceMonthly;
  return (plan.localMonthly as Record<string, number | undefined>)[currency];
}

/** The regions in force: the owner's list, else today's currencies with any older price override folded in. */
export function effectiveRegions(overrides: PricingOverrides): PriceRegion[] {
  const listed = overrides.regions;
  if (listed && listed.length > 0) {
    return listed.some((r) => r.id === WORLD_REGION_ID) ? listed : [...listed, ...defaultRegions().filter((r) => r.id === WORLD_REGION_ID)];
  }
  const base = defaultRegions();
  for (const region of base) {
    for (const [key, entry] of Object.entries(overrides.plans)) {
      const v = region.currency === PLAN_CURRENCY ? entry?.monthly : entry?.byCurrency?.[region.currency as LocalPlanCurrency];
      if (isPrice(v)) region.monthly[key as PlanKey] = v;
    }
  }
  return base;
}

/** The region a country is quoted in. The country is whatever the caller holds (a code or a name); unknown or blank is Rest of world. */
export function regionFor(overrides: PricingOverrides, country: string): PriceRegion {
  const regions = effectiveRegions(overrides);
  let code = countryCode(country);
  if (code === "UK") code = "GB";
  const world = regions.find((r) => r.id === WORLD_REGION_ID) ?? defaultRegions()[7];
  return (code && regions.find((r) => r.id !== WORLD_REGION_ID && r.countries.includes(code))) || world;
}

export interface PlanQuote {
  monthly: number;
  yearly: number;
  currency: string;
  /** Months billed for a year here. */
  months: number;
  region: PriceRegion;
}

/**
 * THE quote for a plan in a country. A region whose currency has no default price
 * (India in INR, say) quotes a tier it has no price for in Rest of world's dollars,
 * whole, so one quote is never in two currencies.
 */
/** Whether a tier has a price anybody may set: not Par (free by definition), not Albatross ("Let's talk"). */
export function hasSettablePrice(key: PlanKey): boolean {
  return PLANS[key].priceMonthly > 0 && !PLANS[key].contactOnly;
}

export function planQuote(plan: Plan, overrides: PricingOverrides, country: string): PlanQuote {
  const region = regionFor(overrides, country);
  const world = effectiveRegions(overrides).find((r) => r.id === WORLD_REGION_ID) ?? defaultRegions()[7];
  // A tier with no published price (Par is free, Albatross is "Let's talk") is never priced by an
  // override: "Free stays free" is the panel's promise, and a stored row (or a hand-made call to
  // `saveTierPrices`) must not be able to break it.
  const priced = hasSettablePrice(plan.key);
  const own = priced && isPrice(region.monthly[plan.key]) ? region.monthly[plan.key] : defaultMonthly(plan, region.currency);
  const used = own !== undefined ? region : world;
  const monthly = own ?? (priced && isPrice(world.monthly[plan.key]) ? world.monthly[plan.key]! : plan.priceMonthly);
  const months = isAnnualMonths(used.annualMonths) ? used.annualMonths : annualMonthsCharged(overrides);
  return { monthly, yearly: monthly * months, currency: used.currency, months, region: used };
}

/** The currency a country is quoted in. */
export function quoteCurrency(overrides: PricingOverrides, country: string): string {
  return planQuote(PLANS.club, overrides, country).currency;
}

/**
 * THE ONE SWITCH for a club whose country and currency disagree (country GB, currency USD).
 * true  = the country wins: the club is quoted in its region's currency (pounds).
 * false = the currency wins: the club is quoted as it was before regions (dollars).
 * Decided by Ajay, 10 Nov 2026 ("go with the team's recommendation"): the country wins.
 * Flipping it is this one line.
 */
export const COUNTRY_BEATS_CURRENCY = true;

/**
 * The country to quote a club by: its own country; and where it has not said, the first
 * country of the region that trades in its currency, so a club that was quoted in pounds
 * for its currency alone is still quoted in pounds.
 */
export function quoteCountryFor(overrides: PricingOverrides, club: { country?: string | null; currency?: string | null }): string {
  const cur = (club.currency ?? "").trim().toUpperCase();
  const byCurrency = () =>
    effectiveRegions(overrides).find((r) => r.id !== WORLD_REGION_ID && r.currency === cur && r.countries.length > 0)?.countries[0] ?? "";
  // The country decides only when it resolves to a region of its own; an unmapped name ("Germany" typed as text),
  // or a country in no region, falls to the currency rule exactly as before regions.
  const countryRegion = regionFor(overrides, club.country ?? "").id !== WORLD_REGION_ID;
  if (COUNTRY_BEATS_CURRENCY) return countryRegion ? (club.country as string) : byCurrency();
  if (cur) return byCurrency();
  return countryRegion ? (club.country as string) : "";
}

/**
 * Months CHARGED for an annual subscription — ten, so two are free.
 *
 * The standard SaaS annual discount, and the one the monetization proposal
 * assumes. DERIVED rather than stored per plan on purpose: the yearly price
 * follows the monthly one, so an override to `effectivePrice` (env today, the
 * owner console later) moves the annual figure with it and there is no second
 * number to keep in step. A tier that ever wanted a different discount would
 * earn its own field; none does yet.
 */
export const ANNUAL_MONTHS_CHARGED = 10;

/**
 * The ANNUAL price to quote for a plan: the effective monthly price times the
 * months charged. Free stays free. Same single-reader discipline as
 * `effectivePrice` — every surface that shows a yearly figure comes through
 * here, so the "$290/yr" on the pricing page and the one on the settings panel
 * are the same number.
 */
export function effectiveAnnualPrice(plan: Plan, overrides: PricingOverrides, country: string): number {
  return planQuote(plan, overrides, country).yearly;
}

/**
 * The months billed for a year NOW: the owner's figure when one is set (the
 * Plans panel on /owner), else `ANNUAL_MONTHS_CHARGED`. The one reader of it:
 * a yearly price, the owner's preview and the words "two months free" all come
 * through here, so they cannot disagree.
 */
export function annualMonthsCharged(overrides: PricingOverrides): number {
  return isAnnualMonths(overrides.annualMonths) ? overrides.annualMonths : ANNUAL_MONTHS_CHARGED;
}

const MONTH_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven"];

/**
 * What paying yearly saves, in words, or null when it saves nothing (twelve
 * months billed). "two months are free"; "one month is free". The FAQ and the
 * owner's panel say it through this, so the sentence is true whatever figure
 * the owner has set.
 */
export function yearlyFreeWords(overrides: PricingOverrides, country: string): string | null {
  const free = 12 - planQuote(PLANS.club, overrides, country).months;
  if (free <= 0) return null;
  return free === 1 ? "one month is free" : `${MONTH_WORDS[free]} months are free`;
}

/**
 * The canonical form of a discount code: trimmed, upper-cased, spaces removed.
 *
 * A code is stored and looked up in this form, so entering it is insensitive to
 * case and stray spaces — the difference between "run-20" typed on a phone and
 * "RUN20" on the record.
 */
export function normalizeDiscountCode(raw: string | null | undefined): string {
  return (raw ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

/** Whether a discount percent is a whole number in the usable 1–100 range. */
export function isValidPercentOff(percentOff: number): boolean {
  return Number.isInteger(percentOff) && percentOff >= 1 && percentOff <= 100;
}

/**
 * A price with a whole-percent discount applied — rounded to whole currency
 * units and never below zero.
 *
 * Pure, so the arithmetic is testable without a code row, and DEFENSIVE at the
 * sink like `effectivePrice`: a percent outside 1–100 returns the price
 * unchanged rather than quoting a wrong or negative number, because a bad
 * discount must never become a bad price on a screen.
 */
export function discountedPrice(price: number, percentOff: number): number {
  if (!isValidPercentOff(percentOff)) return price;
  return Math.max(0, Math.round((price * (100 - percentOff)) / 100));
}

/** The three levers a tier limits. Order is the owner console's field order. */
export const LIMIT_KEYS = ["activeEvents", "staffSeats", "playersPerEvent"] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

/**
 * LIMITS ARE CONFIGURABLE WITHOUT A CODE EDIT, exactly like prices above.
 *
 * The numbers in `PLANS[...].limits` are DEFAULTS. The field cap, the seat
 * count and the active-tournament count are the levers an operator tunes as the
 * business learns what a tier is worth — and, like a price, tuning one must not
 * mean editing this file and shipping a build. So an override layer sits in
 * front of them, the same shape and the same refuses-to-throw discipline as
 * `PricingOverrides`: an env value today (`TOURNEYHQ_LIMITS`), the owner
 * console writing the same JSON tomorrow, and one reader (`effectiveLimit`).
 *
 * It also carries the MASTER SWITCH. `enforce` is false unless an operator sets
 * it true, because turning refusals on for organizations that predate billing
 * would lock them out of tournaments they already run — an outage, not a
 * business model (see services/limits.ts). Enforcement is a decision the owner
 * makes explicitly, from the console.
 *
 * The shape: `{"enforce":true,"plans":{"free":{"playersPerEvent":12}}}`.
 *
 * A limit value may be `null`, which means UNLIMITED and is a real choice,
 * distinct from absent (which falls back to the plan default).
 */
export interface LimitOverrides {
  enforce: boolean;
  plans: Partial<Record<PlanKey, Partial<Record<LimitKey, number | null>>>>;
}

export function parseLimitOverrides(stored: string | null | undefined): LimitOverrides {
  const empty: LimitOverrides = { enforce: false, plans: {} };
  const text = (stored ?? "").trim();
  if (!text) return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return empty;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty;
  const obj = parsed as Record<string, unknown>;

  const out: LimitOverrides = { enforce: obj.enforce === true, plans: {} };
  const plans = obj.plans;
  if (plans && typeof plans === "object" && !Array.isArray(plans)) {
    for (const [key, value] of Object.entries(plans as Record<string, unknown>)) {
      // A plan key nothing knows about is ignored, exactly as pricing does.
      if (!(key in PLANS)) continue;
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const per: Partial<Record<LimitKey, number | null>> = {};
      for (const limit of LIMIT_KEYS) {
        const v = (value as Record<string, unknown>)[limit];
        // null is UNLIMITED, a real choice. A cap is a non-negative integer;
        // "12", NaN, -1 and true are not, and are dropped to the default.
        if (v === null) per[limit] = null;
        else if (typeof v === "number" && Number.isFinite(v) && v >= 0) per[limit] = Math.floor(v);
      }
      if (Object.keys(per).length > 0) out.plans[key as PlanKey] = per;
    }
  }
  return out;
}

/** Overrides from the environment. The owner console supplies the same shape
 *  from stored settings; pass it to the readers directly. */
export function limitOverrides(): LimitOverrides {
  return parseLimitOverrides(process.env.TOURNEYHQ_LIMITS);
}

/**
 * Whether refusals are switched on at all — the owner's master switch, default
 * OFF. Nothing is ever refused while this is false, whatever the numbers say.
 */
export function enforcementEnabled(overrides: LimitOverrides = limitOverrides()): boolean {
  return overrides.enforce === true;
}

/**
 * The limit to APPLY for a plan: the override if the operator set one (a cap or
 * an explicit unlimited), else the plan's own default. One reader, so the gate
 * and the owner console can never disagree about the number.
 */
export function effectiveLimit(
  plan: Plan,
  key: LimitKey,
  overrides: LimitOverrides = limitOverrides(),
): number | null {
  const per = overrides.plans[plan.key];
  if (per && key in per) {
    const v = per[key];
    if (v === null) return null;
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) return Math.floor(v);
  }
  return plan.limits[key];
}

/**
 * The field capacity to APPLY, given the organizer's own capacity and the
 * tier's cap. Pure, so the rule is unit-testable without a database — the
 * services layer supplies the tier cap and this decides the number.
 *
 * `0` is the organizer's "unlimited"; `null` is the tier's "unlimited". An
 * unlimited organizer capacity becomes the tier cap; an unlimited tier leaves
 * the organizer's number alone; otherwise the tighter of the two wins.
 */
export function capacityUnderCap(organizerCapacity: number, tierCap: number | null): number {
  if (tierCap === null) return organizerCapacity;
  if (organizerCapacity <= 0) return tierCap;
  return Math.min(organizerCapacity, tierCap);
}

export interface LimitResult {
  allowed: boolean;
  limit: number | null;
  current: number;
  /** Set when `allowed` is false — safe to show to the user. */
  reason?: string;
}

/**
 * Single entry point for "may this organization add one more?".
 *
 * Reads the EFFECTIVE limit, so an owner override moves the gate with it. This
 * says nothing about whether enforcement is switched ON — that is
 * `enforcementEnabled`, checked by the caller in services/limits.ts, so a
 * `false` here always means the count genuinely exceeds a configured cap.
 */
export function limitCheck(
  planKey: string,
  limit: LimitKey,
  current: number,
  overrides: LimitOverrides = limitOverrides(),
): LimitResult {
  const plan = planFor(planKey);
  const max = effectiveLimit(plan, limit, overrides);
  if (max === null) return { allowed: true, limit: null, current };
  if (current < max) return { allowed: true, limit: max, current };

  return {
    allowed: false,
    limit: max,
    current,
    reason: limitRefusal(plan.name, limit, max),
  };
}

/**
 * The refusal, in a sentence a secretary can act on.
 *
 * It read "The Par plan includes 1 active tournaments. Upgrade to add more."
 * (walked 2026-09-30, trying to start a second tournament on Par): a plural
 * over the number one, and only one of the two ways out. Finishing the
 * tournament you have is the other, and on the free plan it is the usual one.
 */
export function limitRefusal(planName: string, limit: LimitKey, max: number): string {
  const plan = `The ${planName} plan`;
  if (limit === "activeEvents") {
    return max === 1
      ? `${plan} runs one tournament at a time (a knockout or a league that runs over weeks does not count). Complete or delete the one you have to start another, or upgrade to run as many as your season needs.`
      : `${plan} runs up to ${max} tournaments at once. Complete or delete one to start another, or upgrade to run more.`;
  }
  if (limit === "staffSeats") {
    return `${plan} includes ${max} staff ${max === 1 ? "seat" : "seats"}. Remove somebody under Staff & helpers, or upgrade to bring more of your committee in.`;
  }
  return `${plan} holds up to ${max} ${max === 1 ? "player" : "players"} in a tournament. Upgrade for a bigger field.`;
}

/**
 * The retention term in plain words, for wherever a plan is offered.
 *
 * THIS USED TO PROMISE A DELETION THAT NEVER HAPPENED. The sentence read
 * "Scores, players and results are permanently deleted 48 hours after a
 * tournament finishes", in bold on the public pricing page and again before a
 * club's first tournament. Nothing deleted anything. `dueForPurge` in
 * retention.ts decides what is overdue, is fully unit tested, and has never had
 * a caller outside its own tests — no cron in any workflow, none in
 * vercel.json, no route, no script. Every free-plan tournament ever run is
 * still there, players and scores included.
 *
 * A promise to destroy somebody's data is not one to make and not keep, and it
 * is wrong in both directions at once: a club that believed it did not export
 * what it should have, and a player told their name and score would be gone in
 * two days was told something untrue on a page anyone can read.
 *
 * So this says what is TRUE — the plan does not guarantee a finished
 * tournament is kept — and deliberately does not promise to keep one either.
 * That second half matters: "we keep it for good" would be a fresh promise
 * that turns building the purge into a breach of it, which is how a stopgap
 * becomes permanent. `plan-copy.test.ts` holds this wording to whichever of
 * the two is actually implemented, and will allow the blunt version back the
 * day something calls `dueForPurge`.
 */
export function retentionNotice(planKey: string, termsApply = true): string | null {
  const plan = planFor(planKey);
  if (plan.retentionHours === null) return null;
  /**
   * NOW IT IS BUILT, AND IT IS BLUNT (Ajay, 2026-09-29): a Free tournament is
   * deleted the moment it is marked Completed — `wipesOnClose`, called from
   * `setEventStatus`. The history above is why the wording waited for the code.
   *
   * A club that predates the terms is grandfathered and nothing of its is
   * deleted, so it is told nothing: a red box promising a deletion that will
   * not happen is the exact untruth this function spent months undoing.
   */
  if (!termsApply) return null;
  // Not opening with the plan's name: the screens that show this put "On the
  // <name> plan:" in front of it themselves.
  // BOTH ways it goes (2026-09-29): the button, and the close that happens
  // whether or not anybody presses it — a club must not learn of the second
  // from the empty screen it leaves.
  // 2026-10-21 (Ajay: "keep it for 15 days"): completing no longer deletes on the spot. The 15 is
  // written here as a figure because plans.ts cannot import close-terms (which imports this file);
  // plan-copy.test.ts holds the two to one number.
  return `A completed tournament on this plan stays open to view, read-only, for 15 days, and is then deleted — entries, cards, results and money. One nobody completes is deleted ${PAR_LIFESPAN_DAYS} days after its first round is played. Download what you want to keep from Reports first, or upgrade and we'll keep it for you.`;
}

/**
 * WHAT A LAPSED CLUB'S KEPT TOURNAMENTS ARE ON (2026-10-21, decision A4) — said
 * under the Par terms above on the plan panel of a club whose paid plan ended,
 * because those terms are not what happens to them: they are a read-only
 * archive for ARCHIVE_MONTHS (`domain/club-archive.ts`). Not part of
 * `retentionNotice` itself, which the landing page and FAQ print to everybody.
 */
export const LAPSED_ARCHIVE_TERMS =
  `Tournaments kept from your paid plan are not on these terms: they stay open to view, read-only, for ${ARCHIVE_MONTHS} months from the day the plan ended, and are deleted after that unless you choose a plan again. A tournament you start now is.`;

/**
 * The same term in a few words, for a bullet or a one-line plan summary.
 *
 * Here rather than composed at each screen, because it was composed at each
 * screen: the pricing page and the plan panel each built their own sentence out
 * of `retentionHours`, so both went on advertising a 48-hour deletion after the
 * shared notice above had stopped. One reader, like `retentionNotice`.
 */
export function retentionSummary(plan: Plan): string {
  return plan.retentionHours === null ? "results kept for good" : "deleted when the tournament closes";
}

/**
 * Shown where the season table is reached on a plan that does not include it.
 *
 * A constant rather than a string at the call site, so a second surface for
 * this feature cannot describe the same lock in different words. There was
 * briefly a second — a per-event table in services/season.ts — which turned
 * out to be unreachable and was deleted rather than gated twice.
 *
 * The feature was sold and given away: `upgradeBenefits` has pitched "the
 * season table" as a reason to pay since it was written, the nav has carried a
 * "Season standings" item with no plan check, and the only thing that ever
 * gated on `seasonStandings` was a service nothing called.
 */
export const SEASON_LOCKED =
  `The season table comes with ${PLANS.society.name} and above. Every tournament still has its own ` +
  "board — this is the one that adds them up across the season.";

/**
 * Shown in place of the honours board on a plan without it (2026-09-29: Par,
 * for clubs that joined under its terms).
 *
 * The board used to say "Nothing on the board yet. Finished tournaments appear
 * below to be confirmed", which is a promise no Par club can collect on: its
 * tournaments are deleted as they complete, so nothing ever appears below. The
 * tier is named from PLANS so a renamed tier cannot leave this saying the old one.
 */
export const HONOURS_LOCKED =
  `The {honoursBoard} comes with ${PLANS.society.name} and above. On ${PLANS.free.name} a ` +
  "tournament is deleted when it is completed, so there would be no champions to keep on it.";

/**
 * THE CLUB'S LOOK ON A PLAN WITHOUT IT (Ajay, 6 Dec 2026). Par shows nothing of
 * the club: TourneyHQ's logo and TourneyHQ's colours. The tier is named from
 * PLANS so a renamed tier cannot leave these saying the old one.
 */
export const CLUB_BRANDING_LOCKED =
  `Your club's name, logo and colours come with ${PLANS.society.name}. Until then your events show TourneyHQ's logo and colours.`;

/** Shown beside a logo or colour that is stored but not shown on this plan. */
export const CLUB_BRANDING_HELD = `Your logo is saved. It shows again on ${PLANS.society.name} or above.`;

/** Shown beside colours that are stored but not shown on this plan. */
export const CLUB_COLOURS_HELD = `Your colours are saved. They show again on ${PLANS.society.name} or above.`;

/** The refusal under Save, where the press was. */
export const CLUB_BRANDING_REFUSED =
  `Adding a logo or a club colour needs ${PLANS.society.name} or above. Your name and light or dark choice still save.`;

/** Whether this plan keeps data indefinitely. */
export function keepsDataForever(planKey: string): boolean {
  return planFor(planKey).retentionHours === null;
}

/** Feature flags that can be checked by name. */
export type FeatureKey = keyof Plan["features"];

/**
 * Every feature key, at RUNTIME — because a type is erased and an override is
 * a string somebody typed.
 *
 * Derived from a plan rather than written out again: `Object.keys` of the free
 * tier's features IS the set, so a key added to the interface appears here
 * without anybody remembering, and a list that drifts from the interface
 * cannot exist. `no-dead-feature-keys.test.ts` pins that it stays that way.
 */
export const FEATURE_KEYS: FeatureKey[] = Object.keys(PLANS.free.features) as FeatureKey[];

/**
 * Is this feature switched on for this plan?
 *
 * One entry point, so a feature is never gated by an inline plan comparison
 * that somebody later forgets to update. Unknown plan keys fall back to free,
 * which fails closed for everything metered.
 */
export function hasFeature(planKey: string | null | undefined, feature: FeatureKey): boolean {
  return planFor(planKey).features[feature] === true;
}

/**
 * ONE CLUB'S EXCEPTIONS TO ITS TIER, parsed from what is stored.
 *
 * A pure function over a string, so the rule can be tested without a database
 * and so the one place that decides what an override MEANS is not inside a
 * query.
 *
 * REFUSES TO THROW, and that is the whole design. This value is hand-edited —
 * that is its purpose — and it is read on the way to answering "may this club
 * do the thing it is trying to do right now". Malformed JSON, a string where a
 * boolean belongs, a key from a feature that has since been renamed: every one
 * of them is ignored, and the club falls back to exactly what its tier says.
 * A typo in an operations column must never be able to lock a club out of its
 * own tournaments.
 */
export function featureOverrides(stored: string | null | undefined): Partial<Record<FeatureKey, boolean>> {
  const raw = (stored ?? "").trim();
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};

  const out: Partial<Record<FeatureKey, boolean>> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    // Both halves matter: a key nothing knows about is ignored rather than
    // stored, and a truthy string like "false" is NOT a boolean and is not
    // treated as one. JSON written by hand contains both mistakes.
    if (!FEATURE_KEYS.includes(key as FeatureKey)) continue;
    if (typeof value !== "boolean") continue;
    out[key as FeatureKey] = value;
  }
  return out;
}

/**
 * WHAT A TIER HAD BEFORE THE TERMS OF 2026-09-29, and a club that predates them
 * keeps. Ajay moved the honours board off the free plan that day, and every
 * club in production is on the free plan — so a flag flipped with nothing here
 * would have emptied the honours board of every real club at once. New clubs
 * (`planTermsApply`) get the ladder as written; everybody else keeps these.
 */
export const GRANDFATHERED_FEATURES: Partial<Record<PlanKey, FeatureKey[]>> = {
  // clubBranding: Ajay, 6 Dec 2026 — a club that was here before the free terms keeps its look.
  free: ["honours", "clubBranding"],
};

/**
 * What this club may do, tier and exceptions together.
 *
 * The ONE answer. Callers ask this rather than reading `features` themselves,
 * so an override cannot be honoured on one screen and forgotten on another —
 * the shape `standingRows` uses when it returns `[]` on its first line.
 */
export function featureAllowed(
  planKey: string | null | undefined,
  overrides: string | null | undefined,
  feature: FeatureKey,
  /** Whether the club is on the published terms; false (grandfathered) by default. */
  termsApply = false,
): boolean {
  const exception = featureOverrides(overrides)[feature];
  if (exception !== undefined) return exception;
  if (hasFeature(planKey, feature)) return true;
  // A club that predates the terms keeps what its plan gave it before them.
  return !termsApply && (GRANDFATHERED_FEATURES[planFor(planKey).key] ?? []).includes(feature);
}

/**
 * The features that cost money every time they are used, with the words shown
 * to an organizer who reaches one.
 *
 * Kept as data rather than scattered through the screens that gate them so the
 * promise on the upgrade page and the message at the locked door cannot drift
 * apart — they are generated from the same rows.
 */
/**
 * The tier the metered three go to first, when they are switched on — Eagle,
 * by Ajay's decision of 2026-09-29. The copy said "the paid plan", which with
 * four tiers told a Birdie buyer they were getting them.
 */
export const METERED_TIER = PLANS.club.name;

export const METERED_FEATURES: {
  key: FeatureKey;
  /** Short label, for the benefits list. */
  label: string;
  /** What the club gets, one line. */
  benefit: string;
  /** Shown where the feature is reached and unavailable. */
  locked: string;
}[] = [
  {
    key: "sms",
    label: "Text alerts",
    benefit:
      "Send a frost delay or a tee change as a text as well as in the app, to the players who asked for them.",
    locked:
      `Text alerts aren't switched on yet. Your message still reaches everyone in the app — texting is coming with ${METERED_TIER}, because every text costs the club money at the carrier.`,
  },
  {
    key: "cardScan",
    label: "Photograph a scorecard",
    benefit:
      "Photograph a completed card and have the scores read off it for you to check, instead of typing eighteen numbers.",
    locked:
      `Reading a photographed card isn't switched on yet. Enter the scores by hand for now — this is coming with ${METERED_TIER}, because each card read costs money.`,
  },
  {
    key: "aiAssist",
    label: "AjAi drafting",
    benefit:
      "AjAi writes a first draft of your leaderboard commentary, invitation, and round setup, ready for you to edit.",
    locked:
      `AjAi drafting isn't switched on yet. Write it yourself for now — this is coming with ${METERED_TIER}, because each draft costs money.`,
  },
];

/**
 * Why a club on this plan would upgrade, in the order they'd care.
 *
 * Generated rather than written out per screen so a new paid feature appears
 * everywhere upgrades are offered by being added once. Anything the plan
 * already has is left out — a benefits list that includes what you already
 * bought reads as a mistake.
 */
export function upgradeBenefits(planKey: string | null | undefined): string[] {
  const plan = planFor(planKey);
  const out: string[] = [];

  if (plan.retentionHours !== null) {
    // Was "instead of losing them 48 hours after the event" — the same
    // unimplemented deletion, hard-coded here rather than read from the plan.
    out.push("Every finished tournament kept for good, guaranteed.");
  }
  if (plan.limits.activeEvents !== null) {
    out.push("Run as many tournaments at once as your season needs.");
  }
  if (plan.limits.staffSeats !== null && plan.limits.staffSeats < 10) {
    out.push("Bring your committee in — up to ten {organizers} and assistants.");
  }
  if (!plan.features.clubBranding) {
    out.push("Your club's name, logo and colours on every screen, the board and the printed card, with a small Powered by TourneyHQ.");
  }
  // No white-label line: Eagle does not have it (only Albatross does, and that
  // plan is "let's talk", never pitched here), so promising it sold what Eagle
  // does not give.
  if (!plan.features.seasonStandings) {
    // ACROSS SEPARATE TOURNAMENTS, because that is all the flag gates: a
    // league run as one tournament keeps its own week-by-week table on every
    // plan (`LeagueSection`, the week sheet), so "where your teams stand after
    // six weeks" — this line's old words — sold a free club what it already had.
    out.push(
      "The season table across separate tournaments — points, best-of and a qualifying minimum, adding up a season of medals and cups into one order of merit.",
    );
  }
  if (!plan.features.honours) {
    out.push("The {honoursBoard} — every champion the club has had, kept year after year.");
  }
  // The metered ones last and flagged as coming: they are the reason the paid
  // tier exists, but promising them as available today would be a lie until
  // the flags above are on.
  for (const f of METERED_FEATURES) {
    if (!plan.features[f.key]) out.push(`${f.benefit} (coming with ${METERED_TIER}.)`);
  }

  return out;
}

/**
 * Whether this tournament must collect a phone number as well as an email.
 *
 * Email is required where it is the only way IN — see `entryNeedsEmail`, which
 * is the rule this sentence used to state as "everywhere and always". That was
 * true of a tournament signing players in by email and false of one using
 * Round Codes, where `createPlaySession` identifies a player by `Player.id`
 * and never reads an address.
 *
 * Phone is a different question, and the ORGANIZER answers it, per
 * tournament, on every plan: the setting `requirePhone`, off unless they turn
 * it on. The plan plays no part, and neither does how players sign in — a
 * tournament that asks for a mobile asks for it whether its players use email
 * or Round Codes.
 *
 * Until 2026-10-21 the free plan forced a mobile on every entrant (except
 * where players used Round Codes, Ajay 2026-10-17), and only a paid club could
 * stop asking. Ajay ruled that out in the decisions review (item A7, "go with
 * your recommendations"): a forced mobile costs entries, and the members it
 * turns away are disproportionately the older ones who genuinely do not have
 * one. Turning a club's own members away is not a thing to sell the remedy
 * for, so the choice is the club's on every plan.
 *
 * Kept as ONE function rather than a bare read of `requirePhone` at the
 * places that create an entrant, because those places disagreeing is
 * precisely how a rule like this rots, and the next rule about phones needs
 * one place to live. A club-level screen with no tournament passes `false`:
 * no tournament has asked.
 */
export function phoneRequiredFor(eventRequirePhone: boolean): boolean {
  return eventRequirePhone === true;
}

/**
 * EVENT PASSES AND THE SEASONAL PLAN: DECIDED 10 NOV 2026, NOT ON SALE.
 *
 * Ajay's ruling: a one-event pass (priced per player cap, or any field) and a
 * seasonal plan (one tier for a number of months) are the offers, and they are NOT
 * on sale until billing can sell them. Until then they exist in one place: the
 * Plans panel on /owner, where he can set them. They are stored beside the
 * pricing overrides (a `PlatformSetting` row, `services/platform-offers.ts`) and
 * read with the same discipline: `parseOfferSettings` refuses to throw, and a
 * value nobody could have meant falls back to the default.
 *
 * `onSale` is the separate switch, owner-only, OFF by default. EVERY surface
 * that is not the owner's own console reads the offers through
 * `publicOffers`, which hands back nothing while the switch is off, so the
 * switch is the whole of "not on sale" (`offers-are-not-on-sale.test.ts`).
 */
export type OfferPrices = Record<string, number> & { world: number };

export interface EventPass {
  name: string;
  /** Whole units, by region id. Rest of world is always there; a region without its own price is quoted Rest of world's. */
  prices: OfferPrices;
  /** The most players the pass covers, or null for any field. */
  maxPlayers: number | null;
}

export interface SeasonalPlan {
  /** The tier the season is on. */
  tier: PlanKey;
  /** How many months it runs. */
  months: number;
  prices: OfferPrices;
}

export interface OfferSettings {
  /** Owner-only, off by default: whether anything below may be shown outside /owner. */
  onSale: boolean;
  passes: EventPass[];
  seasonal: SeasonalPlan;
}

/** The decided passes (64 is the Birdie field). Owner-only code path: these figures are not public until On sale. */
export const DEFAULT_EVENT_PASSES: readonly EventPass[] = [
  { name: "Event pass", prices: { world: 29 }, maxPlayers: 64 },
  { name: "Any-field pass", prices: { world: 99 }, maxPlayers: null },
];

/** The decided seasonal plan. Owner-only code path: these figures are not public until On sale. */
export const DEFAULT_SEASONAL: SeasonalPlan = { tier: "society", months: 6, prices: { world: 245 } };

/**
 * WHETHER A PASS OR THE SEASON CAN BE BOUGHT AT ALL: no, not until billing sells them (a one-off
 * Checkout, a per-tournament entitlement). "Not advertised until purchasable" (Ajay, 10 Nov), so
 * while this is false the owner's On sale switch cannot be turned on (`cleanOfferInput` refuses it,
 * the panel draws it shut and says why). The day a pass can be bought, this line and that switch
 * are the whole change.
 */
export const OFFERS_CAN_BE_BOUGHT = false;

export const MAX_EVENT_PASSES = 8;
export const MAX_PASS_NAME = 60;
export const MAX_SEASON_MONTHS = 24;

/** The tiers a season may be on: those with a price. */
export function seasonalTiers(): PlanKey[] {
  return (Object.keys(PLANS) as PlanKey[]).filter((k) => PLANS[k].priceMonthly > 0 && !PLANS[k].contactOnly);
}

function cleanOfferPrices(raw: unknown): OfferPrices | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, number> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (REGION_ID.test(id) && isPrice(v)) out[id] = v;
  }
  return out.world === undefined ? null : (out as OfferPrices);
}

function cleanPass(raw: unknown): EventPass | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.trim().slice(0, MAX_PASS_NAME) : "";
  const prices = cleanOfferPrices(r.prices);
  if (!name || !prices) return null;
  const cap = r.maxPlayers;
  if (cap === null) return { name, prices, maxPlayers: null };
  if (typeof cap === "number" && Number.isInteger(cap) && cap >= 1) return { name, prices, maxPlayers: cap };
  return null;
}

function cleanSeasonal(raw: unknown): SeasonalPlan | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const prices = cleanOfferPrices(r.prices);
  const months = r.months;
  if (!prices || typeof months !== "number" || !Number.isInteger(months) || months < 1 || months > MAX_SEASON_MONTHS) return null;
  if (typeof r.tier !== "string" || !seasonalTiers().includes(r.tier as PlanKey)) return null;
  return { tier: r.tier as PlanKey, months, prices };
}

function defaultOffers(): OfferSettings {
  return {
    onSale: false,
    passes: DEFAULT_EVENT_PASSES.map((p) => ({ ...p, prices: { ...p.prices } })),
    seasonal: { ...DEFAULT_SEASONAL, prices: { ...DEFAULT_SEASONAL.prices } },
  };
}

/**
 * The offers as stored, or the defaults. NEVER THROWS. A list that is there
 * (even an empty one: the owner may remove every pass) is kept, less any pass
 * that is not a pass; a list that is missing falls back to the defaults.
 */
export function parseOfferSettings(stored: string | null | undefined): OfferSettings {
  const out = defaultOffers();
  const text = (stored ?? "").trim();
  if (!text) return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return out;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
  const obj = parsed as Record<string, unknown>;
  out.onSale = obj.onSale === true;
  if (Array.isArray(obj.passes)) {
    out.passes = obj.passes.map(cleanPass).filter((p): p is EventPass => p !== null).slice(0, MAX_EVENT_PASSES);
  }
  const seasonal = cleanSeasonal(obj.seasonal);
  if (seasonal) out.seasonal = seasonal;
  return out;
}

/**
 * What a surface OUTSIDE the owner console may show: nothing while the switch is off.
 * The one gate. A new place that quotes a pass or the season calls this, never the stored settings.
 */
export function publicOffers(settings: OfferSettings): { passes: EventPass[]; seasonal: SeasonalPlan | null } {
  if (settings.onSale !== true) return { passes: [], seasonal: null };
  return { passes: settings.passes, seasonal: settings.seasonal };
}

/** A pass's or season's price for a country: its region's price if one was set, else Rest of world's. */
export function offerPrice(prices: OfferPrices, overrides: PricingOverrides, country: string): { amount: number; currency: string } {
  const region = regionFor(overrides, country);
  const set = prices[region.id];
  if (isPrice(set)) return { amount: set, currency: region.currency };
  const world = effectiveRegions(overrides).find((r) => r.id === WORLD_REGION_ID);
  return { amount: prices.world, currency: world?.currency ?? PLAN_CURRENCY };
}
