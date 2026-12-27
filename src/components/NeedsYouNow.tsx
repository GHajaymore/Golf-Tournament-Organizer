import Link from "@/components/RoomLink";
import type { ReactNode } from "react";
import type { NeedsYouItem, NextLine } from "@/lib/domain/needs-you-now";
import { enterTournament } from "@/app/actions/auth";
import { Icon } from "./Icon";
import type { ScreenKey } from "@/lib/domain/console-merges";
import { movedDoor } from "@/lib/domain/moved-door";
import type { ConsoleMode } from "@/lib/console-url";

/**
 * "NEEDS YOU NOW" — the organizer's to-do list, at the top of the dashboard
 * (Ajay, 2026-10-05). One line per thing to do, each with the button that
 * goes and does it; `needsYouNow` decides the lines. `children` is for a
 * thing that needs more than a line — the cut, with its preview and its
 * two-tap approval (`CutReadyCard`).
 *
 * Renders nothing when there is nothing to do: an empty to-do list is not a
 * card worth a place at the top of the screen.
 */
export function NeedsYouNow({
  items,
  shown,
  previewMode = null,
  children,
}: {
  items: NeedsYouItem[];
  /** The redesigned screens shown to this request (`screensShownFor`): a line whose door moved (a reported knockout result) follows its room. Absent, every link is today's. */
  shown?: ReadonlySet<ScreenKey>;
  /** The preview the request is in (`previewModeNow`): a moved door stays inside it. */
  previewMode?: ConsoleMode | null;
  children?: ReactNode;
}) {
  if (items.length === 0 && !children) return null;
  /** Where a line's button leads now: its room while that is shown (`relocate`, through `movedDoor`, as What's next asks it), the preview kept. */
  const doorOf = (item: NeedsYouItem) => movedDoor({ href: item.href, job: item.key, role: "admin", roundId: item.roundId }, shown, previewMode).href;
  return (
    <section aria-label="Needs you now" style={{ marginBottom: 16, display: "flex", flexDirection: "column", gap: 10 }}>
      {items.length > 0 && (
        <div className="card elev-sm" style={{ gap: 0, borderColor: "var(--color-accent-700)" }}>
          <span className="card-kicker" style={{ marginBottom: 4 }}>
            Needs you now
          </span>
          {items.map((item, i) => (
            <div
              // The text, not the key: a cup can list two lineups at once.
              key={item.text}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                flexWrap: "wrap",
                padding: "8px 0",
                borderTop: i === 0 ? "none" : "1px solid var(--color-divider)",
              }}
            >
              <span style={{ fontSize: 15, fontWeight: 600, minWidth: 0 }}>
                {item.key === "disputed" && (
                  <Icon name="warning-circle" style={{ color: "var(--color-danger)", marginRight: 6 }} />
                )}
                {item.text}
              </span>
              <Link href={doorOf(item)} className="btn btn-secondary" style={{ minHeight: 44 }}>
                {item.action} <Icon name="arrow-right" />
              </Link>
            </div>
          ))}
        </div>
      )}
      {children}
    </section>
  );
}

/**
 * "WHAT'S NEXT" — the club's OTHER events, one quiet line each (the secretary's home, 2026-10-24; S3, 6 Dec 2026). `whatsNext`
 * decides the lines, each taken from that event's `eventNext(...).job`: the event's name, its phase and its one job. The OPEN
 * event is not here: its own job is its home's head and its status card, and no line links to the page it is drawn on.
 *
 * A line with a door has one button, for somebody who may act (`mayAct`: the club's `canEdit`), and it ENTERS that event
 * (`enterTournament`, with a place `isJobScreen` allows): a press door (Publish to players, Make results final) lands on that
 * event's home with its dialog open (`?job=`), a room's door on the room. A line that waits has no button at all.
 *
 * Said even when empty: "nothing is waiting on you" is the answer to the question the home exists for.
 */
export function WhatsNext({
  jobs,
  mayAct,
  openEventId,
  named,
  children,
}: {
  jobs: NextLine[];
  mayAct: boolean;
  openEventId: string;
  /**
   * The list's name where something over it draws its heading (Home's aside, K7 piece H6: "Your other events"). The region is
   * then named by it and the card's own "What's next" is not drawn, so the list has one name. Absent, it is today's.
   */
  named?: string;
  children?: ReactNode;
}) {
  const lines = jobs.filter((j) => j.eventId !== openEventId);
  return (
    <section aria-label={named ?? "What's next"} style={{ marginBottom: 16, display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="card elev-sm" style={{ gap: 0 }}>
        {!named && (
          <span className="card-kicker" style={{ marginBottom: 4 }}>
            What&rsquo;s next
          </span>
        )}
        {lines.length === 0 && (
          <p className="text-muted" style={{ fontSize: 14, margin: "6px 0" }}>
            Nothing is waiting on you in the club&rsquo;s other tournaments.
          </p>
        )}
        {lines.map((line, i) => (
          <div
            key={`${line.eventId}-${line.key}`}
            data-job={line.key}
            data-quiet={line.quiet ? "true" : "false"}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
              padding: "8px 0",
              borderTop: i === 0 ? "none" : "1px solid var(--color-divider)",
            }}
          >
            <span style={{ fontSize: 15, minWidth: 0 }} className={line.quiet ? "text-muted" : undefined}>
              <span style={{ fontWeight: 600 }}>{line.eventName}</span>
              <span className="text-muted"> · {line.phaseWord} · </span>
              {line.text}
            </span>
            {mayAct && line.action && line.href && (
              <form action={enterTournament.bind(null, line.eventId, line.href)}>
                <button type="submit" className="btn btn-secondary" style={{ minHeight: 44 }}>
                  {line.action} <Icon name="arrow-right" />
                </button>
              </form>
            )}
          </div>
        ))}
      </div>
      {children}
    </section>
  );
}
