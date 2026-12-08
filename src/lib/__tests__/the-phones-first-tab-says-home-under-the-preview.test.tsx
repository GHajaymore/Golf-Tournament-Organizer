import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * THE PHONE'S FIRST TAB, DRAWN BY THE BAR ITSELF (F2 of the #1545 gate). `primaryTabs` is held by `nav-tabs`' own tests, but nothing
 * went red if `MobileTabBar` stopped passing it `{ preview }`: the bar then read "Dashboard" under a menu that says "Home". This draws
 * the bar, as `a-press-in-the-build-preview-stays-in-it.test.tsx` does, and reads the first tab's word. Every name is invented.
 */
let search = "stepper=1";
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

import { MobileTabBar } from "@/components/MobileTabBar";
import type { NavSection } from "@/lib/nav";

const sections: NavSection[] = [
  {
    label: "Event",
    items: [
      { key: "dashboard", label: "Dashboard", href: "/dashboard", icon: "ph ph-squares-four", tier: "at-desk" },
      { key: "leaderboard", label: "Leaderboard", href: "/leaderboard", icon: "ph ph-trophy", tier: "at-desk" },
      { key: "entry", label: "Score entry", href: "/entry", icon: "ph ph-pencil-simple", tier: "at-desk" },
    ],
  },
];

/** The words of the bar's tabs, in order. */
function tabWords(preview: boolean): string[] {
  const html = renderToStaticMarkup(<MobileTabBar sections={sections} name="zz Quillstone" role="admin" viewRole="admin" initials="ZQ" brand={null} preview={preview} />);
  const bar = html.slice(html.indexOf('class="m-tabbar'), html.indexOf("</nav>"));
  return [...bar.matchAll(/<a [^>]*class="m-tab"[^>]*>.*?<span>([^<]*)<\/span>/g)].map((m) => m[1]);
}

describe("the phone's tab bar, as drawn", () => {
  it("reads Home first under the preview, and the other two as ever", () => {
    search = "stepper=1";
    expect(tabWords(true)).toEqual(["Home", "Board", "Scores"]);
  });

  it("reads Dashboard first with no preview", () => {
    search = "";
    expect(tabWords(false)).toEqual(["Dashboard", "Board", "Scores"]);
  });
});
