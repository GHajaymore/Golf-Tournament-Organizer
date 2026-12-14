import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";

/**
 * A ROOM OR A ROW WITH NOTHING TO EDIT SAYS WHY, in one look (design C, section 0.6).
 *
 *   empty     one sentence; its act, when there is one, is in the dock
 *   waiting   what it waits for. With `loading`, ruled bars stand where the figures will be: no shimmer, no spinner
 *   refused   the machine's own sentence with a warning edge, then the way out
 *   locked    a lock, the reason, the way out. Never "To do", never "Setup locked"
 *
 * The words are handed in: the machine's sentence is not reworded here. Each state is an icon or a shape AND words, never a
 * colour alone.
 */
export type RoomStateKind = "empty" | "waiting" | "refused" | "locked";

export interface WayOut {
  says: string;
  href: string;
}

const ICON: Record<RoomStateKind, string | null> = { empty: null, waiting: "clock", refused: "warning-circle", locked: "lock" };
const ROLE: Record<RoomStateKind, "status" | "alert" | undefined> = { empty: undefined, waiting: "status", refused: "alert", locked: undefined };

export function RoomState({
  kind,
  says,
  wayOut = null,
  loading = false,
}: {
  kind: RoomStateKind;
  says: string;
  wayOut?: WayOut | null;
  /** Waiting for the app itself, not for a person or a date. */
  loading?: boolean;
}) {
  const icon = ICON[kind];
  return (
    <div className={`r-state is-${kind}`} data-room-state={kind} role={ROLE[kind]} aria-busy={loading || undefined}>
      {icon && !loading && <Icon name={icon} />}
      <div className="r-state-words">
        <span>{says}</span>
        {wayOut && (
          <Link className="r-link" href={wayOut.href}>
            {wayOut.says}
          </Link>
        )}
        {loading && (
          <span className="r-bars" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        )}
      </div>
    </div>
  );
}
