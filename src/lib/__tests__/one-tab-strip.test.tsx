import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readSource } from "./source";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => <a href={href} {...rest}>{children as never}</a> }));

const { ScreenTabs } = await import("@/components/setup/ScreenTabs");
const { PlayersTabs } = await import("@/components/players/PlayersTabs");
const { playerTabsFor } = await import("@/lib/domain/players-tabs");

/**
 * ONE TAB STRIP, AND THE TAB YOU ARE ON IS THE MOST MARKED (backlog B154 K1, D-R13-1).
 *
 * Three strips drew a screen's tabs: `ScreenTabs` (Messages), `PlayersTabs` (the Players room) and the board's own inline
 * strip on `/leaderboard`. The first two marked the current tab with a bare `.btn`, which has no border and no fill
 * (design-system.css), so beside bordered `.btn-secondary` tabs the one you were on was the LEAST marked. The board marked
 * it by weight and an accent border. Now every strip is `ScreenTabs`, and that is the way it marks the current tab.
 */
const anchors = (html: string) => html.match(/<a\b[^>]*>[^<]*<\/a>/g) ?? [];
const isCurrent = (a: string) => a.includes('aria-current="page"');
const marked = (a: string) => /font-weight:\s*700/.test(a) && /border-color:\s*var\(--color-accent-200\)/.test(a);

describe("the strip marks the tab you are on", () => {
  const tabs = [
    { key: "a", label: "Conversations", href: "/messages" },
    { key: "b", label: "Announcements", href: "/messages?tab=announcements" },
    { key: "c", label: "Third", href: "/messages?tab=c" },
  ];

  it.each(tabs.map((t) => t.key))("with %s current: one aria-current, and it alone is bold with an accent border", (active) => {
    const links = anchors(renderToStaticMarkup(<ScreenTabs label="Messages" tabs={tabs} active={active} />));
    expect(links).toHaveLength(3);
    expect(links.filter(isCurrent)).toHaveLength(1);
    const current = links.find(isCurrent)!;
    expect(current).toContain(`>${tabs.find((t) => t.key === active)!.label}</a>`);
    expect(marked(current)).toBe(true);
    expect(links.filter((a) => !isCurrent(a)).filter(marked)).toEqual([]);
  });

  it("every tab, the current one included, is the same bordered button (never a bare .btn)", () => {
    const links = anchors(renderToStaticMarkup(<ScreenTabs label="Messages" tabs={tabs} active="b" />));
    for (const a of links) expect(a).toMatch(/class="btn btn-secondary"/);
  });

  it("CONTROL: the old current tab (a bare .btn, no weight, no border) is seen as unmarked", () => {
    const old = '<a href="/x" aria-current="page" class="btn" style="min-height:48px">Conversations</a>';
    expect(marked(old)).toBe(false);
    expect(old).not.toMatch(/class="btn btn-secondary"/);
  });
});

describe("the Players room's strip is the one strip", () => {
  it("draws ScreenTabs: named Players, wrapping, 48px, the current tab marked", () => {
    const html = renderToStaticMarkup(
      <PlayersTabs tabs={playerTabsFor({ hasTeamRound: true, hasCup: true })} active="flights" search="stepper=1&build=1" />,
    );
    expect(html).toContain('aria-label="Players"');
    expect(html).toContain("data-screen-tabs");
    expect(html).toContain("flex-wrap:wrap");
    expect(html).not.toContain("overflow-x");
    const current = anchors(html).filter(isCurrent);
    expect(current).toHaveLength(1);
    expect(current[0]).toContain(">Flights</a>");
    expect(current[0]).toContain("min-height:48px");
    expect(marked(current[0])).toBe(true);
  });
});

describe("no screen draws a tab strip of its own (the three that did)", () => {
  /** A strip of one's own: an `aria-current` written in the file, rather than handed to `ScreenTabs`. */
  const drawsItsOwn = (src: string) => /aria-current/.test(src);
  const files = [
    ["src", "components", "players", "PlayersTabs.tsx"],
    ["src", "app", "(app)", "leaderboard", "views", "page.tsx"],
    ["src", "app", "(app)", "messages", "page.tsx"],
  ];

  it.each(files.map((f) => [f.join("/"), f] as const))("%s draws ScreenTabs and no strip of its own", (_name, parts) => {
    const src = readSource(...parts);
    expect(src).toContain("<ScreenTabs");
    expect(drawsItsOwn(src)).toBe(false);
  });

  it("CONTROL: the board's old inline strip is seen as its own", () => {
    const old = `<nav aria-label="Boards"><Link href={t.href} aria-current={t.view === asked ? "page" : undefined}>x</Link></nav>`;
    expect(drawsItsOwn(old)).toBe(true);
    expect(old).not.toContain("<ScreenTabs");
  });
});
