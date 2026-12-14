"use client";
import { usePathname } from "next/navigation";
import "./phone.css";
import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";
import { LOGO_SIZE } from "@/components/Logo";
import { OrgBrand, type Brand } from "@/components/OrgBrand";
import type { LifecycleTrack } from "@/lib/domain/lifecycle-track";
import { stepperOpenOn } from "@/lib/domain/lifecycle-words";
import { EVENT_SCOPE_WORD } from "@/lib/domain/event-words";
import type { PhoneNav } from "@/lib/nav-phone";
import { upFrom } from "@/lib/shell-here";

/**
 * THE PHONE'S TOP BAR (RD-16): one level up, which event, and where it stands. It is the old lockup bar, the event bar and the
 * strip's chip in one row of 52px, and nothing else stands above a room.
 *
 * On the club's own screens it names the club and no event: those screens are about none of them (the list of events has no level above
 * it). The right end is kept clear on a day of play, where Suspend play is pinned over it (`play-status-control.css`).
 */
export interface PhoneBarProps {
  brand?: Brand | null;
  /** The open event; none where no event is open. */
  event: { name: string; dates: string } | null;
  track: Pick<LifecycleTrack, "phase" | "phaseWord"> | null;
  /** An organizer may open another event from here. */
  canSwitch: boolean;
  nav: PhoneNav;
  /** The address: read from the router; given only by a test. */
  here?: string;
}

export function PhoneBar({ brand, event, track, canSwitch, nav, here: told }: PhoneBarProps) {
  const path = usePathname();
  const here = told ?? path ?? "";
  const up = upFrom(here, [...nav.tabs, ...nav.sheet.flatMap((g) => g.rows)], nav.club);
  const open = event && track && !nav.club.includes(here) ? { name: event.name || "Untitled tournament", dates: event.dates, phase: track.phase, word: track.phaseWord } : null;
  const words = open && (
    <>
      <span className="sp-name">
        <span className="sp-name-text">{open.name}</span>
        {canSwitch && <Icon name="arrows-left-right" />}
      </span>
      <span className="sp-meta">
        <span className="sp-phase">{open.word}</span> {open.dates && <span className="sp-dates">{open.dates}</span>}
      </span>
    </>
  );
  return (
    // On Home the page's own section says where the tournament is; everywhere else this one does. One of that name, never two.
    <section className="sp-top mobile-only no-print sh-frame" aria-label={!open ? "Club" : stepperOpenOn(here) ? EVENT_SCOPE_WORD : "Where this tournament is"}>
      {up && (
        <Link href={up.href} prefetch={false} className="sp-up" aria-label={`Up to ${up.label}`}>
          <Icon name="caret-left" />
        </Link>
      )}
      {!open ? (
        <div className="sp-brand">
          <OrgBrand brand={brand} size={LOGO_SIZE.sm} />
        </div>
      ) : canSwitch ? (
        <Link href="/tournaments" prefetch={false} className="sp-event" data-phase={open.phase}>
          <span className="sr-only">Switch event: </span>
          {words}
        </Link>
      ) : (
        <div className="sp-event" data-phase={open.phase}>
          {words}
        </div>
      )}
    </section>
  );
}
