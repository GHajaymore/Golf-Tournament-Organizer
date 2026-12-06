import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { stripComments, readSource } from "./source";
import { PLANS, upgradeBenefits, retentionNotice, METERED_FEATURES, PAR_LIFESPAN_DAYS, type FeatureKey } from "@/lib/plans";
import { KEPT_AFTER_COMPLETE_DAYS } from "@/lib/domain/close-terms";
import { golfTermsFor, inClubWords } from "@/lib/domain/golf-terms";

/**
 * What a club gets for its money has to be SAID somewhere.
 *
 * The pricing model has always been complete in code and invisible on screen:
 * no route mentioned PLANS, the landing page said "Start free" twice and
 * priced nothing, and `upgradeBenefits` — the function whose entire job is to
 * list what upgrading buys — was called by nothing at all. Written, correct,
 * and read by nobody.
 *
 * The failure mode is quiet in the direction that costs a club real work:
 * free keeps results 48 HOURS, and today they can only discover that after
 * the results are gone.
 *
 * So these are guards rather than notes. A feature added to the paid tier
 * without appearing in the pitch, or a pitch nothing renders, fails here.
 */

/** Every .tsx under src, so "is it rendered" is asked of the whole app. */
function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "__tests__" || entry === "node_modules") continue;
      tsxFiles(full, out);
    } else if (entry.endsWith(".tsx") || entry.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

const appSource = tsxFiles(join(process.cwd(), "src"))
  .filter((f) => !f.includes("__tests__") && !f.endsWith(join("lib", "plans.ts")))
  .map((f) => stripComments(readFileSync(f, "utf8")))
  .join("\n");

describe("what a club gets for its money is actually said", () => {
  it("every paid-tier feature is named in the upgrade pitch", () => {
    const free = PLANS.free.features;
    const paid = PLANS.club.features;
    // As a British club reads it: the pitch holds `{honoursBoard}`-style tokens
    // that the plan panel fills with the club's words (`golf-terms.ts`).
    const pitch = upgradeBenefits("free").map((b) => inClubWords(b, golfTermsFor("uk"))).join(" ").toLowerCase();

    // A feature the paid tier has and free does not IS the reason to pay.
    // Adding one and not saying so leaves a club paying for something it was
    // never told about — which is also how a feature goes unused.
    const paidOnly = (Object.keys(paid) as FeatureKey[]).filter((k) => paid[k] && !free[k]);
    expect(paidOnly.length, "no paid-only features at all — check the plans").toBeGreaterThan(0);

    for (const key of paidOnly) {
      // Matched on the words a human would use, because the pitch is prose
      // and must never be the flag name in a sentence.
      const words: Record<string, RegExp> = {
        whiteLabel: /branding/i,
        clubBranding: /logo and colou?rs/i,
        seasonStandings: /season table/i,
        honours: /honours board/i,
      };
      const pattern = words[key];
      expect(
        pattern,
        `${key} is a paid-only feature with no phrase to look for. Add one here and a line to upgradeBenefits — a club cannot buy what nobody mentions.`,
      ).toBeTruthy();
      if (!pattern) continue;
      expect(pattern.test(pitch), `${key} is paid-only but the upgrade pitch never mentions it`).toBe(true);
    }
  });

  it("the season table is pitched as what it gates — across separate tournaments", () => {
    // `seasonStandings` gates `seriesTable` and nothing else. A league played
    // as ONE tournament has its own week-by-week table on every plan, so a
    // pitch that sells "where your teams stand after six weeks" sells a free
    // club something it already has.
    const line = upgradeBenefits("free").find((b) => /season table/i.test(b)) ?? "";
    expect(line).toMatch(/across separate tournaments/i);
    expect(line).not.toMatch(/after (six|\d+) weeks/i);
  });

  it("the metered features are pitched as coming, not as included", () => {
    const pitch = upgradeBenefits("free").join(" ");
    for (const f of METERED_FEATURES) {
      // They are dark on BOTH tiers today. Promising them as available would
      // be a lie a club would notice on the first bill, so each is pitched by
      // what it DOES and marked as not here yet.
      if (PLANS.club.features[f.key]) continue;
      expect(pitch.toLowerCase()).toContain(f.benefit.slice(0, 40).toLowerCase());
      expect(pitch).toContain("coming with Eagle");
    }
  });

  it("states free's term bluntly — and only because something now deletes", () => {
    /**
     * THE PROMISE MAY NOT OUTRUN THE IMPLEMENTATION, in both directions.
     *
     * For months this pinned the soft wording ("doesn't guarantee"), because
     * the sentence it replaced promised a 48-hour deletion that nothing
     * performed. On 2026-09-29 Ajay decided a Free tournament is deleted the
     * moment it is completed, and `setEventStatus` does it. So the notice says
     * so — and this asserts the deleter is WIRED in the same breath, so the
     * blunt sentence cannot outlive the code again.
     */
    const notice = retentionNotice("free");
    expect(notice, "free must state its retention term").toBeTruthy();
    // 2026-10-21: a completed Par tournament is kept read-only for KEPT_AFTER_COMPLETE_DAYS, then
    // deleted — the notice says the same number the rule uses.
    expect(notice!).toContain(`read-only, for ${KEPT_AFTER_COMPLETE_DAYS} days, and is then deleted`);
    // AND the close nobody has to press (2026-09-29): the sweep deletes a Par
    // tournament this many days after its golf began, so the notice says so.
    expect(notice!).toContain(`${PAR_LIFESPAN_DAYS} days after its first round is played`);
    expect(notice!, "the club must be told how to keep what it wants").toMatch(/Reports/);

    const actions = readSource("src/app/actions/tournament.ts");
    const body = actions.slice(actions.indexOf("export async function setEventStatus("));
    const status = body.slice(0, body.indexOf("\nexport ", 10));
    expect(status, "completing no longer asks whether it deletes").toMatch(/await wipesOnCloseFor\(eventId\)/);
    // Since 2026-10-21 completing starts the fifteen days (it stamps the close), and the daily
    // sweep is what deletes — so the notice's "and is then deleted" is held to BOTH halves.
    expect(status, "completing no longer starts the fifteen days").toMatch(/closesAt:\s*closesAtOnComplete\(/);
    const sweep = readSource("src/lib/services/par-sweep.ts");
    expect(sweep, "nothing deletes a Par tournament once its close is due").toMatch(/purgeEvents\(/);

    // A grandfathered club is not told a deletion that will not happen to it.
    expect(retentionNotice("free", false)).toBeNull();
    // And the paid tier must not claim a limit it does not have.
    expect(retentionNotice("club")).toBeNull();
  });

  it("the upgrade pitch reaches a screen", () => {
    /**
     * `upgradeBenefits` was written and called by NOTHING. A list of reasons
     * to pay that no screen renders is the same as no list — the identical
     * fault the settings-help guard was written for, one module along.
     */
    expect(
      appSource.includes("upgradeBenefits"),
      "upgradeBenefits is written but no screen calls it, so no club ever reads what upgrading buys",
    ).toBe(true);
  });

  it("the price is on a screen, not only in the model", () => {
    // A club cannot decide on a number it is never shown. Screens render the
    // CONFIGURABLE price through `effectivePrice`, never `priceMonthly` raw, so
    // an override (env today, the owner console later) reaches the club rather
    // than only the schema. Assert the resolver is what a screen calls.
    expect(
      /effectivePrice/.test(appSource),
      "no screen renders the price via effectivePrice — the app knows what it charges and never shows it",
    ).toBe(true);
  });
});

describe("a tier promises only what the app does", () => {
  it("no plan claims a handicap-authority integration", () => {
    /**
     * The Club blurb said "WHS posting" and the public landing printed it. It
     * was untrue — GHIN lookup and posting are a deliberate stub,
     * integrations/ghin.ts — and "WHS" is the word the landing's handicap copy
     * refuses, because it claims an endorsement nobody has given.
     */
    for (const plan of Object.values(PLANS)) {
      expect(plan.blurb, `${plan.key}'s blurb`).not.toMatch(/\bWHS\b|GHIN|World Handicap|posting/i);
    }
  });

  it("the landing's free card reads its field cap from the plan", () => {
    // It said "As many players as turn up" under a blurb saying "up to ten".
    // The Season card has always read its cap from PLANS; now both do.
    const landing = stripComments(readFileSync(join(process.cwd(), "src", "app", "page.tsx"), "utf8"));
    expect(landing).toContain("PLANS.free.limits.playersPerEvent");
    expect(landing).not.toContain("As many players as turn up");
  });
});
