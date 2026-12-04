import type { CSSProperties, ReactNode } from "react";

/**
 * THE ONE WRAPPER FOR A TABLE THAT MAY SCROLL SIDEWAYS (B187).
 *
 * A box that scrolls must be reachable by keyboard, or somebody who cannot use a
 * pointer can never see the columns past the edge (axe `scrollable-region-focusable`,
 * serious). So the wrapper is a focusable region with a name: `tabIndex={0}`,
 * `role="region"` and an accessible name. `label` is REQUIRED, so no caller can
 * forget it; say what the table is, as its caption or heading would ("Tier mix").
 *
 * The focus ring is `.table-scroll:focus-visible` in `globals.css`, from the theme's
 * accent token. `src/lib/__tests__/table-scroll-is-one-component.test.tsx` refuses a
 * raw `table-scroll` anywhere else.
 */
export function TableScroll({
  label,
  className,
  style,
  children,
}: {
  /** What the table is, in words a screen reader can announce. Required. */
  label: string;
  /** Extra classes, after `table-scroll`. */
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <div
      className={className ? `table-scroll ${className}` : "table-scroll"}
      style={style}
      tabIndex={0}
      role="region"
      aria-label={label}
    >
      {children}
    </div>
  );
}
