// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * BEHAVIOUR, not the flag (Ajay, 6 Dec 2026, "Yes, only Albatross"): for each
 * plan, a club WITH an uploaded logo goes through the real path — the
 * subscription row, `brandForEvent` / `emailBrandFor`, then the header
 * component, the sidebar and the email — and TourneyHQ is on the screen and in
 * the email for every plan but "enterprise".
 */
const row = { plan: "free" as string, logoUrl: "https://zz.example.invalid/logo.png" };

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("@/app/actions/auth", () => ({ signOutAction: async () => {}, setPreviewAction: async () => {} }));
vi.mock("@/lib/push-client", () => ({ releaseThisDevicesPush: async () => {} }));
vi.mock("@/lib/db", () => {
  const org = () => ({
    id: "zz-org",
    name: "ZZ Ridgeline Golf Club",
    shortName: "ZZ Ridgeline",
    brandDisplay: "short",
    logoUrl: row.logoUrl,
    subscription: { plan: row.plan },
  });
  return {
    prisma: {
      event: { findUnique: async () => ({ organization: org() }) },
      organization: { findUnique: async () => org() },
    },
  };
});

import { brandForEvent } from "@/lib/services/organization";
import { emailBrandFor } from "@/lib/services/email-brand";
import { emailDocument } from "@/lib/domain/email-layout";
import { OrgBrand } from "@/components/OrgBrand";
import { Sidebar } from "@/components/Sidebar";

/** The words a person reads, tags stripped (the wordmark is drawn in pieces); alt text counts. */
function says(html: string): boolean {
  // Walk the markup once: text outside tags is read; inside a tag only the alt
  // text is read. No pattern strips tags, so nothing can be left half-stripped.
  let text = "";
  let tag = "";
  let inTag = false;
  for (const ch of html) {
    if (inTag) {
      if (ch === ">") {
        inTag = false;
        const alt = /alt="([^"]*)"/.exec(tag);
        if (alt) text += ` ${alt[1]} `;
        tag = "";
      } else tag += ch;
    } else if (ch === "<") inTag = true;
    else text += ch;
  }
  return /tourney\s*hq/i.test(text);
}

const PLANS_UNDER_RULING = ["free", "society", "club", "enterprise"];

async function everything(plan: string, logoUrl = "https://zz.example.invalid/logo.png") {
  row.plan = plan;
  row.logoUrl = logoUrl;
  const brand = await brandForEvent("zz-event");
  const header = renderToStaticMarkup(<OrgBrand brand={brand} tagline />);
  const sidebar = renderToStaticMarkup(
    <Sidebar sections={[]} name="zz Sam" role="admin" viewRole="admin" initials="ZS" brand={brand} />,
  );
  const mail = emailDocument({
    subject: "zz",
    bodyHtml: "<p>zz</p>",
    whyHtml: "zz",
    base: "https://zz.example.invalid",
    brand: await emailBrandFor("zz-org", "https://zz.example.invalid"),
  });
  return { header, sidebar, mail };
}

describe("TourneyHQ is on every plan's screens and emails but Albatross's", () => {
  beforeEach(() => {
    row.plan = "free";
  });

  for (const plan of PLANS_UNDER_RULING) {
    const hides = plan === "enterprise";
    it(`${plan}, with its own logo uploaded: TourneyHQ is ${hides ? "absent" : "present"}`, async () => {
      const { header, sidebar, mail } = await everything(plan);
      for (const [where, out] of Object.entries({ header, sidebar, mail })) {
        expect(says(out), `${plan} ${where}`).toBe(!hides);
      }
      // The club's own logo is on the page in every case; it only LEADS on Albatross.
      expect(header).toContain("zz.example.invalid/logo.png");
    });
  }

  it("CONTROL: Albatross with NO logo uploaded still shows TourneyHQ", async () => {
    const { header, mail } = await everything("enterprise", "");
    expect(says(header)).toBe(true);
    expect(says(mail)).toBe(true);
  });
});
