import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * A PRESS IN `?stepper=1&build=1` STAYS IN IT (WA-36). The menu, the tab bar and every `Link` of the console were drawn with the
 * preview's FIRST word only (`consoleUrl(href, "preview")`) or none, so the next press landed in the old rooms. They now ask the
 * address the page was opened at (`useKeepingPreview`), and this draws each with that address and reads the hrefs it produced.
 * Every name is invented.
 */
let search = "stepper=1&build=1";
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

import { NavSections } from "@/components/NavSections";
import { MobileTabBar } from "@/components/MobileTabBar";
import RoomLink from "@/components/RoomLink";
import type { NavSection } from "@/lib/nav";

const sections: NavSection[] = [
  {
    label: "Event",
    items: [
      { key: "stages", label: "Rounds", href: "/stages", icon: "ph ph-stack", tier: "at-desk" },
      { key: "leaderboard", label: "Leaderboard", href: "/leaderboard?round=r1", icon: "ph ph-trophy", tier: "at-desk" },
    ],
  },
];

const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, "&")).filter((h) => h.startsWith("/") || h.startsWith("http"));

beforeEach(() => {
  search = "stepper=1&build=1";
});

describe("a link drawn inside the build preview keeps both of its words", () => {
  it("the menu", () => {
    const got = hrefs(renderToStaticMarkup(<NavSections sections={sections} pathname="/dashboard" preview />));
    expect(got).toEqual(["/stages?stepper=1&build=1", "/leaderboard?round=r1&stepper=1&build=1"]);
  });

  it("the phone's tab bar", () => {
    const got = hrefs(renderToStaticMarkup(<MobileTabBar sections={sections} name="zz Quillstone" role="admin" viewRole="admin" initials="ZQ" brand={null} preview />));
    const tabs = got.filter((h) => h.startsWith("/leaderboard"));
    expect(tabs, "the tab bar drew the Board tab").toHaveLength(1);
    expect(tabs[0]).toBe("/leaderboard?round=r1&stepper=1&build=1");
  });

  it("RoomLink, the one Link of the console, and a link already carrying it is not doubled", () => {
    const got = hrefs(renderToStaticMarkup(<><RoomLink href="/registration">Entries</RoomLink><RoomLink href="/stages?stepper=1&build=1">Rounds</RoomLink></>));
    expect(got).toEqual(["/registration?stepper=1&build=1", "/stages?stepper=1&build=1"]);
  });

  it("a plain preview keeps its one word, and no preview adds none", () => {
    search = "stepper=1";
    expect(hrefs(renderToStaticMarkup(<RoomLink href="/registration">Entries</RoomLink>))).toEqual(["/registration?stepper=1"]);
    search = "";
    for (const h of ["/a?b=1&c=%20d#e", "https://example.invalid/p?q=1#h", "//example.invalid/x"]) expect(hrefs(renderToStaticMarkup(<RoomLink href={h}>x</RoomLink>))).toEqual([h]);
    expect(hrefs(renderToStaticMarkup(<RoomLink href="/registration">Entries</RoomLink>))).toEqual(["/registration"]);
    expect(hrefs(renderToStaticMarkup(<NavSections sections={sections} pathname="/dashboard" preview={false} />))).toEqual(["/stages", "/leaderboard?round=r1"]);
  });

  it("an address outside the app is left alone", () => {
    search = "stepper=1&build=1";
    expect(hrefs(renderToStaticMarkup(<RoomLink href="https://example.invalid/x">Out</RoomLink>))).toEqual(["https://example.invalid/x"]);
  });
});
