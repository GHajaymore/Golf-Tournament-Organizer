import Link from "next/link";

/**
 * A SCREEN'S TAB STRIP, FOR THE KIT (R13): a row of links, one of them current. A SERVER component: each tab is a
 * `<Link>` to its own address, so a press is a navigation and the address says which tab is open.
 *
 * It computes nothing. `tabs` carry the hrefs the caller built (through `keepingPreview`, so a press never drops
 * the preview), `active` names the current one, and `label` is the strip's accessible name. Phone rule: each tab is
 * 48px tall, the row wraps rather than scrolls, and every flex child has `min-width: 0`, so nothing pushes a phone
 * wide. The current tab carries `aria-current="page"`.
 *
 * THE ONE STRIP (B154 K1, D-R13-1). The Players room (`PlayersTabs`) and the board's views (`/leaderboard`) each drew
 * their own: Players scrolled sideways at 44px, and both marked the current tab with a bare `.btn`, which has no
 * border and no fill, so the tab you were on was the LEAST marked of the row. Every tab is now the same bordered
 * button, and the current one is told by weight and an accent border (the board's way), as well as `aria-current`.
 * `one-tab-strip.test.tsx` holds it.
 */
export interface ScreenTab {
  key: string;
  label: string;
  href: string;
}

export function ScreenTabs({ label, tabs, active }: { label: string; tabs: readonly ScreenTab[]; active: string }) {
  return (
    <nav aria-label={label} data-screen-tabs style={{ margin: "0 0 16px", minWidth: 0 }}>
      <ul style={{ display: "flex", flexWrap: "wrap", gap: 6, listStyle: "none", margin: 0, padding: 0, minWidth: 0 }}>
        {tabs.map((t) => {
          const current = t.key === active;
          return (
            <li key={t.key} style={{ minWidth: 0 }}>
              <Link
                href={t.href}
                aria-current={current ? "page" : undefined}
                data-screen-tab={t.key}
                className="btn btn-secondary"
                style={{
                  minHeight: 48,
                  minWidth: 0,
                  display: "inline-flex",
                  alignItems: "center",
                  ...(current ? { fontWeight: 700, borderColor: "var(--color-accent-200)" } : {}),
                }}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
