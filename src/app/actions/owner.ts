"use server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isOwner } from "@/lib/owner";
import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import {
  PLANS, LIMIT_KEYS, ANNUAL_MONTHS_CHARGED, effectiveRegions, hasSettablePrice,
  isValidPercentOff, keepsDataForever,
  type PlanKey, type LimitKey, type PriceRegion,
} from "@/lib/plans";
import { cleanAnnualMonths, cleanOfferInput, cleanRegionInputs, type OfferInput, type RegionInput } from "@/lib/domain/plan-edit";
import { saveOfferSettings } from "@/lib/services/platform-offers";
import { storedPricingOverrides } from "@/lib/services/platform-pricing";
import { clubArchiveSummary, endPaidPlan, liftArchive } from "@/lib/services/club-archive";
import { paidPlanRunning } from "@/lib/domain/club-deletion";
import { savePricingOverride } from "@/lib/services/platform-pricing";
import { drainClubWaitlists } from "@/lib/services/waitlist";
import { saveLimitOverride } from "@/lib/services/platform-limits";
import { createDiscount, setDiscountActive } from "@/lib/services/platform-discounts";
import { setSignInsOpen } from "@/lib/services/signins-switch";
import { buildDemoClub, demoMark, type DemoLinks } from "@/lib/services/demo-club";
import { sendEarlyListCodes as sendCodes } from "@/lib/services/early-list";
import { ownerClockInWords } from "@/lib/services/owner-clock";
import { loadCatalogueRows, noteCatalogueLoad } from "@/lib/services/catalogue-load";
import { CHUNK_ROWS, type LoadCounts } from "@/lib/domain/catalogue-load";

/**
 * Owner-only writes — the platform's own controls, not a club's.
 *
 * The owner console is otherwise read-only; this is the one file that changes
 * the business. Every export is gated on `isOwner` against `OWNER_EMAILS` and
 * FAILS CLOSED to a "not found": a caller who is not the owner is told exactly
 * what the console's own page tells a stranger, so a probe of this endpoint
 * cannot even confirm it exists.
 */

export interface OwnerActionResult {
  ok: boolean;
  error?: string;
}

/**
 * GO LIVE, OR HOLD AGAIN — the one switch for launch (Ajay, 2026-10-21: "make sure its an easy
 * control which we can flip back to allow signup / signin"; 2026-10-23: "one switch to say let's go
 * live"). A row, not a deploy: every page listed in `go-live.ts` follows it on the next page anybody
 * opens. It can only open what production's hold shut; it never shuts dev, CI or a preview
 * (`services/signins-switch.ts`).
 */
export async function setAccountsOpen(open: boolean): Promise<OwnerActionResult & { now?: "open" | "held" }> {
  const session = await getSession();
  if (!session || !isOwner(session.email)) return { ok: false, error: "Not found." };
  if (typeof open !== "boolean") return { ok: false, error: "Say open or held." };
  const now = await setSignInsOpen(open);
  // Every public page reads it, not only / and /owner — the whole router cache, as prices do.
  revalidatePath("/", "layout");
  return { ok: true, now };
}

/**
 * DEMO CLUB: CREATE / REFRESH (Ajay, 2026-10-24). Builds the invented demo club
 * and its two tournaments, or builds them again from nothing — the same press
 * either way, and safe to press twice. Ajay presses it in production himself;
 * nothing else there can. Refused, with nothing written, when a club that is
 * not the demo holds the demo's name (`services/demo-club.ts`).
 */
export async function refreshDemoClub(): Promise<OwnerActionResult & { links?: DemoLinks }> {
  const session = await getSession();
  if (!session || !isOwner(session.email)) return { ok: false, error: "Not found." };
  const built = await buildDemoClub({ mark: demoMark() });
  if (!built.ok) return { ok: false, error: built.error };
  revalidatePath("/owner");
  revalidatePath("/demo");
  return { ok: true, links: built.links };
}

/**
 * SEND THE EARLY-LIST CODES — the owner's own press, once live (2026-10-23). Never part of Go live
 * and never automatic: the card shows who is waiting and the email they will get, and this runs only
 * when the owner presses Send and confirms. Today's mail allowance is kept; the rest wait for his
 * next press (`services/early-list.ts`).
 */
export async function sendEarlyListCodes(): Promise<OwnerActionResult & { sent?: number; later?: number; nextAt?: string | null }> {
  const session = await getSession();
  if (!session || !isOwner(session.email)) return { ok: false, error: "Not found." };
  const res = await sendCodes();
  revalidatePath("/owner");
  // When the rest can go, in words on the owner's own clock — said beside the press.
  const nextAt = res.nextAt ? await ownerClockInWords(session.userId, res.nextAt) : null;
  return { ok: res.ok, error: res.error, sent: res.sent, later: res.later, nextAt };
}

/**
 * LOAD THE COURSE CATALOGUE — one request's worth of rows from the file `scripts/export-catalogue.ts`
 * wrote (Ajay, J29). The owner's browser reads the file and sends it in chunks; nobody holds
 * production's database, the app does the writing. Each row is judged by `judgeRow` (a `gca:` id is
 * refused, a card `cardRefusal` refuses is skipped, never stored blank); the rows are added or
 * updated, never deleted. The counts come back, and an audit line is kept.
 */
export async function loadCourseCatalogue(
  rows: unknown,
  load?: { id: string; part: number; of: number },
): Promise<OwnerActionResult & { counts?: LoadCounts }> {
  const session = await getSession();
  if (!session || !isOwner(session.email)) return { ok: false, error: "Not found." };
  if (!Array.isArray(rows) || rows.length === 0) return { ok: false, error: "That request held no courses." };
  if (rows.length > CHUNK_ROWS * 3) return { ok: false, error: "That request held too many courses; nothing was loaded." };
  // One audit line per load: its requests share the id the browser made for it.
  const id = load && typeof load.id === "string" && /^\w{4,32}$/.test(load.id) ? load.id : randomUUID().replace(/-/g, "").slice(0, 12);
  const part = load && Number.isInteger(load.part) && load.part > 0 ? load.part : 1;
  const of = load && Number.isInteger(load.of) && load.of >= part ? load.of : part;
  const counts = await loadCatalogueRows(rows);
  await noteCatalogueLoad(session.email, counts, new Date(), id, part, of);
  return { ok: true, counts };
}

/**
 * PUT ONE CLUB ON A TIER — Par, Birdie, Eagle or Albatross.
 *
 * Nothing in the app could change a club's plan before this; it was a hand
 * edit in the database, so Albatross could not be given to anybody without
 * one. Found by the club's name, exactly (case aside), and refused when that
 * name matches more than one club rather than guessing which was meant.
 *
 * MOVING A PAID CLUB TO PAR ENDS ITS PLAN, so it goes through `endPaidPlan`,
 * as a plan ended at Stripe does: every tournament it holds is kept read-only
 * for the twelve months the terms promise (H17 F1). Writing `plan` alone left
 * them to the Par sweep, which deleted a running league the same night.
 *
 * Otherwise only `plan` moves. Whether the club is held to the published terms
 * (`planTermsApply`) is a fact about when it joined and is never touched here —
 * a grandfathered club moved to Par does not start losing tournaments. The
 * sweep never reaches them, so nothing of its is archived either.
 *
 * REFUSED WHILE THE CLUB PAYS ONLINE. Its plan follows its payment, so the next
 * message from Stripe would put back whatever was set here, and a club moved to
 * Par would go on being charged with its tournaments frozen.
 */
export async function setClubPlan(
  clubName: string,
  plan: string,
): Promise<OwnerActionResult & { club?: string; kept?: { until: string; tournaments: number } }> {
  const session = await getSession();
  if (!session || !isOwner(session.email)) return { ok: false, error: "Not found." };
  if (!(plan in PLANS)) return { ok: false, error: "Pick one of the four tiers." };
  const name = clubName.trim();
  if (!name) return { ok: false, error: "Type the club's name." };

  // The demo club has no plan to set: it is never billed and never limited (docs/claude/demo-club.md).
  const matches = await prisma.organization.findMany({
    where: { name: { equals: name, mode: "insensitive" }, isDemo: false },
    select: { id: true, name: true },
    take: 2,
  });
  if (matches.length === 0) return { ok: false, error: `No club is called “${name}”.` };
  if (matches.length > 1) {
    return { ok: false, error: `More than one club is called “${name}”, so nothing was changed.` };
  }

  const org = matches[0];
  const done = await prisma.$transaction(async (tx): Promise<"pays-online" | "ended" | "moved"> => {
    const row = await tx.subscription.findUnique({
      where: { organizationId: org.id },
      select: { plan: true, planTermsApply: true, status: true, provider: true, providerSubscriptionId: true },
    });
    if (row && row.plan !== plan && paidPlanRunning(row)) return "pays-online";
    if (row?.planTermsApply && keepsDataForever(row.plan) && !keepsDataForever(plan)) {
      await endPaidPlan(tx, org.id, new Date());
      return "ended";
    }
    await tx.subscription.upsert({
      where: { organizationId: org.id },
      update: { plan },
      // No row is a club that predates the terms, so a new row keeps it so.
      create: { organizationId: org.id, plan, planTermsApply: false },
    });
    // A paid plan arranged directly is the club paying again: a lapsed club's
    // archive lifts, exactly as resubscribing through Stripe lifts it.
    if (keepsDataForever(plan)) await liftArchive(tx, org.id);
    return "moved";
  });
  if (done === "pays-online") {
    return { ok: false, error: `${org.name} pays for its plan online, so its plan follows that payment. Cancel its subscription in Stripe first, then set the tier here.` };
  }
  // A higher cap opens places (2026-10-09), as it does when the club pays online.
  await drainClubWaitlists(org.id);
  revalidatePath("/owner");
  if (done !== "ended") return { ok: true, club: org.name };
  const archive = await clubArchiveSummary(org.id);
  return { ok: true, club: org.name, ...(archive ? { kept: { until: archive.until, tournaments: archive.tournaments } } : {}) };
}

/**
 * Set the monthly price of one or more tiers.
 *
 * Whole currency units, zero or more — the same shape `priceMonthly` uses and
 * `effectivePrice` reads. The value is validated here and again in
 * `savePricingOverride`, so nothing but a clean number reaches the row every
 * pricing surface renders from. An unknown plan key is ignored, never stored.
 */
export async function saveTierPrices(
  prices: Record<string, number>,
  /**
   * The rest of the Plans panel's prices, saved in the SAME press so a half-saved panel cannot happen:
   * `regions` is every region but Rest of world with its prices (a blank or `null` is "the default");
   * `annualMonths` is the months billed for a year in every region that has no figure of its own
   * (`null` is "the default", 10).
   */
  more?: { regions?: RegionInput[]; annualMonths?: number | null },
): Promise<OwnerActionResult> {
  const session = await getSession();
  if (!session || !isOwner(session.email)) return { ok: false, error: "Not found." };
  // A public endpoint: the types are erased, so a string or a number here must be refused, not thrown on
  // (`"annualMonths" in 5` throws).
  if (!prices || typeof prices !== "object" || Array.isArray(prices)) return { ok: false, error: "The prices did not arrive." };
  if (more !== undefined && (more === null || typeof more !== "object" || Array.isArray(more))) {
    return { ok: false, error: "The regions did not arrive." };
  }

  let regions: PriceRegion[] | undefined;
  if (more?.regions) {
    const made = cleanRegionInputs(more.regions);
    if (typeof made === "string") return { ok: false, error: made };
    regions = made;
  }

  let annualMonths: number | null | undefined;
  if (more && "annualMonths" in more) {
    const m = cleanAnnualMonths(more.annualMonths);
    if (typeof m === "string") return { ok: false, error: m };
    annualMonths = m === ANNUAL_MONTHS_CHARGED ? null : m;
  }

  const clean: Partial<Record<PlanKey, number>> = {};
  for (const [key, monthly] of Object.entries(prices)) {
    if (!(key in PLANS)) continue;
    // Par is free and Albatross is "Let's talk": neither has a price to set (`planQuote` holds that too).
    if (!hasSettablePrice(key as PlanKey)) continue;
    const n = Number(monthly);
    if (!Number.isFinite(n) || n < 0) {
      return { ok: false, error: `${key}: a price is a number, zero or more.` };
    }
    clean[key as PlanKey] = Math.round(n);
  }

  await savePricingOverride(clean, { regions, annualMonths });
  // Every price on the site is derived from this, so clear the whole router
  // cache — the landing page, the settings panel and the schema.org offer all
  // move together, which is the point of one source.
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Save the event passes, the seasonal plan and their "on sale" switch.
 *
 * Decided 10 Nov 2026 and NOT on sale until billing can sell them: `onSale` is
 * false unless the owner turns it on here, and every surface but /owner reads
 * the offers through `publicOffers`, which is empty while it is off. Validated
 * by `cleanOfferInput` (no negative price, a cap of 1 or more or "any field",
 * a paid tier for the season) and again by the parser inside the service.
 */
export async function saveOffers(input: OfferInput): Promise<OwnerActionResult> {
  const session = await getSession();
  if (!session || !isOwner(session.email)) return { ok: false, error: "Not found." };

  const regionIds = effectiveRegions(await storedPricingOverrides()).map((r) => r.id);
  const clean = cleanOfferInput(input, regionIds);
  if (typeof clean === "string") return { ok: false, error: clean };
  await saveOfferSettings(clean);
  revalidatePath("/owner");
  return { ok: true };
}

/**
 * Set the tier LIMITS and the enforcement master switch.
 *
 * The counterpart to `saveTierPrices`, writing the other half of what a tier is
 * — its caps (active tournaments, staff seats, field size) and whether they are
 * enforced at all. `enforce` is the safety catch: OFF by default, and turning it
 * on begins refusing over-limit adds across every club at once, which is why it
 * is a deliberate switch and not implied by setting a number.
 *
 * Validated here and again inside `saveLimitOverride`, so nothing but clean caps
 * reach the row the entry gates read. A blank field means "no cap" (unlimited);
 * an unknown plan key or a negative number is refused.
 */
export async function saveTierLimits(input: {
  enforce: boolean;
  plans: Record<string, Record<string, number | null>>;
}): Promise<OwnerActionResult> {
  const session = await getSession();
  if (!session || !isOwner(session.email)) return { ok: false, error: "Not found." };

  const plans: Partial<Record<PlanKey, Partial<Record<LimitKey, number | null>>>> = {};
  for (const [key, limits] of Object.entries(input.plans ?? {})) {
    if (!(key in PLANS)) continue;
    const per: Partial<Record<LimitKey, number | null>> = {};
    for (const limit of LIMIT_KEYS) {
      if (!(limit in limits)) continue;
      const v = limits[limit];
      if (v === null) {
        per[limit] = null; // an explicit "unlimited"
        continue;
      }
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) {
        return { ok: false, error: `${key} · ${limit}: a limit is a whole number, zero or more.` };
      }
      per[limit] = Math.floor(n);
    }
    if (Object.keys(per).length > 0) plans[key as PlanKey] = per;
  }

  await saveLimitOverride({ enforce: input.enforce === true, plans });
  // The gates read this per request, but revalidate so the console itself
  // re-renders with the saved values rather than a stale render.
  revalidatePath("/owner");
  return { ok: true };
}

export interface CreateDiscountResult extends OwnerActionResult {
  /** The generated code, so the console can show it the moment it is made. */
  code?: string;
  percentOff?: number;
}

/**
 * Generate a discount code — a percentage off, for the owner to hand out.
 *
 * The owner sets the percent and, optionally, a label, a redemption cap and an
 * expiry; the code is generated and returned so it can be copied straight away.
 * Validated here and again in the service.
 */
export async function createDiscountCode(input: {
  percentOff: number;
  label?: string;
  maxRedemptions?: number | null;
  expiresAt?: string | null;
}): Promise<CreateDiscountResult> {
  const session = await getSession();
  if (!session || !isOwner(session.email)) return { ok: false, error: "Not found." };

  const percentOff = Math.round(Number(input.percentOff));
  if (!isValidPercentOff(percentOff)) {
    return { ok: false, error: "A discount is a whole percent from 1 to 100." };
  }

  const max = input.maxRedemptions == null ? null : Math.round(Number(input.maxRedemptions));
  if (max != null && (!Number.isFinite(max) || max < 1)) {
    return { ok: false, error: "A redemption limit is a whole number of one or more, or blank for no limit." };
  }

  let expiresAt: Date | null = null;
  if (input.expiresAt) {
    const d = new Date(input.expiresAt);
    if (Number.isNaN(d.getTime())) return { ok: false, error: "That expiry date doesn't look right." };
    expiresAt = d;
  }

  try {
    const made = await createDiscount({
      percentOff,
      label: input.label ?? "",
      maxRedemptions: max,
      expiresAt,
    });
    revalidatePath("/owner");
    return { ok: true, code: made.code, percentOff: made.percentOff };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't create the code." };
  }
}

/** Switch a discount code on or off. */
export async function setDiscountCodeActive(code: string, active: boolean): Promise<OwnerActionResult> {
  const session = await getSession();
  if (!session || !isOwner(session.email)) return { ok: false, error: "Not found." };
  await setDiscountActive(code, active === true);
  revalidatePath("/owner");
  return { ok: true };
}
