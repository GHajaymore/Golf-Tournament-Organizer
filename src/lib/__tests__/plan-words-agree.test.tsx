import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { faqItem } from "@/lib/landing/faq";
import { planDiff } from "@/lib/landing/plan-diff";
import { landingPrices } from "@/lib/landing/pricing";
import { editionFor } from "@/lib/landing/edition";
import { HONOURS_LOCKED, PLANS, parsePricingOverrides, retentionSummary } from "@/lib/plans";
import { KEPT_AFTER_COMPLETE_DAYS } from "@/lib/domain/close-terms";
import { readSource } from "./source";

/**
 * THE PUBLISHED WORDS ABOUT A PLAN SAY ONE THING, AND IT IS WHAT THE APP DOES (H17 F10 and F11).
 *
 * The app, read first: a completed Par tournament is kept, read-only, for fifteen days (`closesAtOnComplete`);
 * every organizer and assistant on an event is a seat (`staffSeatCount`); a plan with white-label replaces our mark
 * with the club's (`clubLeads`); a nine-hole round is left out of the club handicap record.
 */
const text = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const prices = landingPrices(editionFor("US"), parsePricingOverrides(undefined));
const faq = (id: string) => text(renderToStaticMarkup(<>{faqItem(id).a({ prices, email: "zz@example.invalid", launch: "live" })}</>));

describe("what Par keeps", () => {
  it("is fifteen days everywhere it is said in a few words, never 'when it is completed'", () => {
    const row = planDiff(prices, "live").find(([name]) => name === "Results kept")![1].map((c) => text(renderToStaticMarkup(<>{c}</>)));
    expect(retentionSummary(PLANS.free)).toBe(`results kept ${KEPT_AFTER_COMPLETE_DAYS} days, then deleted`);
    expect(row).toEqual([`Kept ${KEPT_AFTER_COMPLETE_DAYS} days, then deleted`, "Kept for good", "Kept for good"]);
    expect(HONOURS_LOCKED).toContain(`kept for ${KEPT_AFTER_COMPLETE_DAYS} days after it is completed and then deleted`);
  });
});

describe("who uses a seat", () => {
  it("is every organizer and assistant, for one event or many, and no player", () => {
    const said = faq("team");
    expect(said).toContain("Each organizer or assistant uses one seat, however many events they help with, and even for just one.");
    expect(said).toContain("Players never use a seat.");
    expect(said).not.toMatch(/doesn.t use a seat/);
  });
});

describe("whose mark an Eagle club sees", () => {
  it("is its own, in place of ours, as the price page says", () => {
    expect(PLANS.club.features.whiteLabel).toBe(true);
    expect(faq("branding")).toContain(`On the ${PLANS.club.name} plan your own name and logo take the place of ours.`);
  });
});

describe("why a nine-hole round is left out of the club handicap record", () => {
  it("is said as the record's own rule, not laid on the Rules (5.1b: one nine plus an expected score, since 2024)", () => {
    const src = readSource("src/components/ClubHandicapPanel.tsx");
    expect(src).toContain('"nine-hole": "nine holes, and this record is worked from eighteen-hole rounds only"');
    expect(src).not.toMatch(/the Rules pair/);
  });
});
