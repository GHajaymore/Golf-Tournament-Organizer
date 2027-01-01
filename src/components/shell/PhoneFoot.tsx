"use client";
import { usePathname, useSearchParams } from "next/navigation";
import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";
import type { StepperPress } from "@/components/LifecycleStepper";
import type { LifecycleTrack } from "@/lib/domain/lifecycle-track";
import { stepperOpenOn } from "@/lib/domain/lifecycle-words";
import type { PhoneNav } from "@/lib/nav-phone";
import { doorHere, roomSaysNext } from "@/lib/shell-here";
import type { Who } from "./AccountParts";
import { MoreSheet } from "./MoreSheet";
import { RailNow } from "./RailNow";

/**
 * THE PHONE'S FOOT (RD-16): everything the thumb needs, in one block at the bottom of the window.
 *
 *   the Now line   what is next and its one press, on one row. Not on Home (its job card says it), not in a room with a foot of its own
 *                  (`roomSaysNext`), not on the club's screens, and not when there is nothing to press
 *   the tabs       Home, the two rooms for where the event is, and More (`phoneNav`, worked out on the server)
 *   the sheet      every other room, behind More (`MoreSheet`)
 *
 * It is the LAST thing in the page and sticks to the window's foot, so it takes its own room and never lies over the end of a page:
 * there is no height to keep in step with it. A room's dock stands on it (`--r-tabs`, phone.css).
 */
export interface PhoneFootProps {
  nav: PhoneNav;
  track: LifecycleTrack | null;
  press: StepperPress;
  who: Who;
  /** The addresses whose page says what is next in its own Dock on this request (`docksShown`, from the layout): no Now line there. */
  docked: readonly string[];
  /** The address: read from the router; given only by a test. */
  here?: string;
}

export function PhoneFoot({ nav, track, press, who, docked, here: told }: PhoneFootProps) {
  const path = usePathname();
  const search = useSearchParams()?.toString() ?? "";
  const here = told ?? path ?? "";
  const at = doorHere([...nav.tabs, ...nav.sheet.flatMap((g) => g.rows)], here, search);
  const asks = !stepperOpenOn(here) && !roomSaysNext(here, docked) && !nav.club.includes(here);
  return (
    <div className="sp-foot mobile-only no-print sh-frame">
      {asks && track && <RailNow track={track} press={press} here={here} line />}
      <nav className="sp-tabs" aria-label="Main">
        {nav.tabs.map(
          (t) =>
            t.href && (
              <Link key={t.key} href={t.href} className="sp-tab" aria-current={t.key === at ? "page" : undefined}>
                {t.icon && <Icon name={t.icon} />}
                <span>{t.label}</span>
              </Link>
            ),
        )}
        <MoreSheet groups={nav.sheet} at={at} here={here} who={who} />
      </nav>
    </div>
  );
}
