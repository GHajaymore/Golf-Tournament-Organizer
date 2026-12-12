import Link from "@/components/RoomLink";
import type { Step } from "@/lib/domain/tournament-status";
import { Icon } from "./Icon";

/**
 * Persistent "which tournament am I in" strip, shown on every authenticated
 * screen — the app supports managing more than one event, and nothing else
 * on most screens confirms which one you're editing.
 */
export function EventContextBar({
  name,
  dates,
  course,
  city,
  status,
  canSwitch,
  compact = false,
  chip = true,
}: {
  /**
   * Draw the status chip. False while the lifecycle stepper (B03) is drawn under this bar: its head
   * says the same chip, and one screen says it once (the panel, 9 Nov).
   */
  chip?: boolean;
  /**
   * One line, whatever the name — a casual round's (2026-10-06). Its name IS
   * its players ("Ann Zed & Bea Zed v Cat Zed & Dot Zed"), every one of them
   * named again on the card below, and wrapping it pushed "Switch event" onto
   * a second line and the fourth player's row off the first screen.
   */
  compact?: boolean;
  name: string;
  dates: string;
  course: string;
  city: string;
  /**
   * THE STATUS CARD'S CHIP (PR 3; `cardTagOf`, 11 Dec 2026): `tournamentStatus(facts)`'s step, its
   * words and their tone — "Setting up · results in", "Upcoming", "Live · Suspended",
   * "Play over" ("Live" and its `dot` only on a day of play) — never the stored status read through `STATUS_META`, which
   * said "Setting up" over a tournament being played (D5) and "Live" over one
   * whose play was over (2d). `detail` is the line under "Play over".
   */
  status: { step: Step; chip: string; tag: string; detail: string; dot: boolean };
  canSwitch: boolean;
}) {
  const location = [course, city].filter(Boolean).join(", ");

  return (
    <div
      className="event-context-bar"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        borderBottom: "1px solid var(--color-divider)",
        background: "var(--color-surface)",
        flexWrap: compact ? "nowrap" : "wrap",
      }}
    >
      <Icon name="flag-pennant" weight="fill" style={{ color: "var(--color-accent-200)", fontSize: 15, flex: "none" }} />
      <span
        className="ecb-name"
        style={{
          fontWeight: 600,
          fontSize: 13,
          ...(compact ? { minWidth: 0, flex: "0 1 auto", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } : {}),
        }}
      >
        {name || "Untitled tournament"}
      </span>
      {/* The round's screen says where it is played, under its heading. */}
      {!compact && (
        <span className="text-muted ecb-meta" style={{ fontSize: 13 }}>
          {[dates, location].filter(Boolean).join(" · ")}
        </span>
      )}
      {chip && (
        <span className={`tag ${status.tag}`} style={{ fontSize: 13, flex: "none" }}>
          {status.dot && <Icon name="circle" weight="fill" style={{ fontSize: 13, marginRight: 4 }} />}
          {status.chip}
        </span>
      )}
      {/* "Every round closed · results not released" — the second line the
          UI/UX panel asked for under "Play over" (8.3 Q5), in the secondary
          style, never a second chip. */}
      {chip && !compact && status.detail && (
        <span className="text-muted" style={{ fontSize: 13 }}>
          {status.detail}
        </span>
      )}
      <div style={{ flex: 1 }} />
      {canSwitch && (
        <Link
          /**
           * THE LIST, WHICH IS ITS OWN SCREEN NOW.
           *
           * This pointed at `/event` — 6,330px of configuring ONE tournament,
           * with the switcher 440px of it — because there was nowhere else
           * for it to go. Worse, WHERE that 440px sat depended on the
           * lifecycle: the switcher leads once a tournament is launched and
           * trails while the setup rail is still talking. That is a good rule
           * with a walkthrough behind it — an organizer following the guide
           * to fill in a date should not be met with a form for creating
           * another tournament — but it meant the most pressed link in the
           * console landed somewhere different depending on state, and never
           * on what it asked for.
           *
           * A fragment (`/event#tournaments`) fixed the landing and left the
           * screen still doing two jobs. `/tournaments` is the rest of it:
           * switching, creating, copying and deleting are about the SET of
           * tournaments, which is club-level, and the sidebar's Club group
           * already drew that line.
           */
          href="/tournaments"
          // `touch-target` gives it 44px of height on a coarse pointer without
          // changing how it looks: it is a navigational control, not a link
          // inside a sentence, and at 19px it was the last thing on the
          // dashboard a thumb could miss.
          className="text-muted touch-target"
          style={{ fontSize: 13, display: "inline-flex", alignItems: "center", gap: 4, flex: "none", whiteSpace: "nowrap" }}
        >
          <Icon name="arrows-left-right" /> Switch event
        </Link>
      )}
    </div>
  );
}
