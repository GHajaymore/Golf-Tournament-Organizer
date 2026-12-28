"use client";
import { useEffect, useId, useRef } from "react";
import { useSearchParams } from "next/navigation";
import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";
import type { StepperPress } from "@/components/LifecycleStepper";
import type { LifecycleTrack } from "@/lib/domain/lifecycle-track";
import { stepperOpenOn } from "@/lib/domain/lifecycle-words";
import { EVENT_SCOPE_WORD } from "@/lib/domain/event-words";
import type { ShellNav, ShellRow, ShellState } from "@/lib/nav-shell";
import { MORE_FOR_EVENT, doorHere, pathOf, roomSaysNext } from "@/lib/shell-here";
import { RailNow } from "./RailNow";
import { StopMark } from "./StopMark";

/**
 * THE RAIL: which event, where it stands, what is next, and every room of it in the order a club works through them. The menu and
 * the progress track are one list (`shellNav`), so a stop's state is said on the row that opens it and nowhere else.
 *
 * A ROW'S LINK IS ITS NAME ALONE, stretched over the row: a screen reader hears "Entries, link" and then "To do, nobody has entered
 * yet" as its description, and the whole 44px row is the target. Here is `aria-current="page"` on the link; the Now is
 * `aria-current="step"` on its row. The rail never reorders, and it scrolls on its own where the window is short.
 */
export interface EventRailProps {
  event: { name: string; dates: string };
  /** An organizer may open another event from here. */
  canSwitch: boolean;
  nav: Pick<ShellNav, "home" | "groups" | "more">;
  track: LifecycleTrack;
  press: StepperPress;
  /** The addresses whose page says what is next in its own Dock on this request (`docksShown`, from the layout): no Now block there. */
  docked: readonly string[];
}

/** A row with nothing to do says its state and no more: the room says why it is fixed, and the way out. */
const WORD_ALONE: readonly ShellState[] = ["locked", "not-used", "optional"];

export function EventRail({ event, canSwitch, nav, track, press, docked, here = "", club = false }: EventRailProps & { here?: string; club?: boolean }) {
  const rail = useRef<HTMLElement>(null);
  const uid = useId();
  const search = useSearchParams()?.toString() ?? "";
  // On the club's own screens the bar says where she is. Helpers opens a part of Club settings, so the rail would mark it there too.
  // Anywhere else it is the phone's own question (`doorHere`), so the two frames mark the same room: the board, or its Bracket view.
  const rooms = [...(nav.home ? [nav.home] : []), ...nav.groups.flatMap((g) => g.rows), ...nav.more].filter((r) => r.room);
  const at = club ? null : doorHere(rooms, here, search);
  const home = stepperOpenOn(here);

  // The row of the room just opened is in view, without moving the page: the rail's own scroll, and only as far as it must.
  useEffect(() => {
    const el = rail.current;
    if (!el) return;
    // The head (the event, what is next) stays while the rooms scroll, so a row is brought into view below it, and Shift+Tab lands below it too.
    const head = el.querySelector<HTMLElement>(".sh-event");
    const sticky = head !== null && getComputedStyle(head).position === "sticky";
    el.style.scrollPaddingTop = sticky && head ? `${head.offsetHeight}px` : "";
    const row = el.querySelector<HTMLElement>('a[aria-current="page"]')?.closest<HTMLElement>(".sh-row");
    if (!row) return;
    const box = el.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    const top = box.top + (sticky && head ? head.offsetHeight : 0);
    if (r.top < top) el.scrollTop -= top - r.top + 8;
    else if (r.bottom > box.bottom) el.scrollTop += r.bottom - box.bottom + 8;
  }, [here]);

  const row = (r: ShellRow) => {
    const isHere = r.key === at;
    const note = `${uid}${r.key}`;
    // A stop whose work is on this very screen is said, not pressed: a link to where you are goes nowhere.
    const link = r.href && (isHere || r.room || pathOf(r.href) !== here) ? r.href : null;
    return (
      <li
        key={r.key}
        className="sh-row"
        data-key={r.key}
        data-state={r.stop?.state}
        data-here={isHere ? "" : undefined}
        data-beneath={r.beneath ? "" : undefined}
        aria-current={r.stop?.now ? "step" : undefined}
      >
        {r.stop ? <StopMark state={r.stop.state} required={r.stop.required} /> : <span className="sh-icon">{r.icon && !r.beneath && <Icon name={r.icon} />}</span>}
        <span className="sh-row-body">
          {link ? (
            <Link href={link} prefetch={false} className="sh-link" aria-current={isHere ? "page" : undefined} aria-describedby={r.stop ? note : undefined}>
              {r.label}
            </Link>
          ) : (
            <span className="sh-link">{r.label}</span>
          )}
          {r.stop && (
            <span id={note} className="sh-says">
              <span className="sh-word">{r.stop.word}</span>
              {r.stop.reason && !WORD_ALONE.includes(r.stop.state) && <span className="sh-why"> {r.stop.reason}</span>}
            </span>
          )}
        </span>
      </li>
    );
  };

  return (
    <aside ref={rail} className="app-sidebar no-print sh-frame sh-rail" aria-label="Event">
      {/* On Home the page's own section says where the tournament is; everywhere else this one does. One of that name, never two. */}
      <section className="sh-event" aria-label={home ? EVENT_SCOPE_WORD : "Where this tournament is"} data-phase={track.phase}>
        <p className="sh-name">{event.name || "Untitled tournament"}</p>
        <p className="sh-meta">
          <span className="sh-phase" data-phase={track.phase}>
            {track.phase === "complete" && <Icon name="check" />} {track.phaseWord}
          </span>
          {event.dates && <span className="sh-dates">{event.dates}</span>}
        </p>
        {canSwitch && here !== "/tournaments" && (
          <Link href="/tournaments" prefetch={false} className="sh-switch">
            <Icon name="arrows-left-right" /> Switch event
          </Link>
        )}
        {!home && !roomSaysNext(here, docked) && !club && <RailNow track={track} press={press} here={here} />}
      </section>
      <nav className="sh-nav" aria-label="This event's rooms">
        {nav.home && <ul className="sh-rows">{row(nav.home)}</ul>}
        {nav.groups.map(
          (g) =>
            g.rows.length > 0 && (
              <div key={g.key} role="group" aria-labelledby={`${uid}${g.key}`} data-group={g.key}>
                <p className="sh-group" id={`${uid}${g.key}`}>
                  {g.title}
                </p>
                <ul className="sh-rows">{g.rows.filter((r) => !r.folded).map(row)}</ul>
                {g.rows.some((r) => r.folded) && (
                  <details className="sh-fold">
                    <summary>{`${g.rows.filter((r) => r.folded).length} more`}</summary>
                    <ul className="sh-rows">{g.rows.filter((r) => r.folded).map(row)}</ul>
                  </details>
                )}
              </div>
            ),
        )}
        {nav.more.length > 0 && (
          <div role="group" aria-labelledby={`${uid}more`} data-group="more">
            <p className="sh-group" id={`${uid}more`}>
              {MORE_FOR_EVENT}
            </p>
            <ul className="sh-rows">{nav.more.map(row)}</ul>
          </div>
        )}
      </nav>
    </aside>
  );
}
