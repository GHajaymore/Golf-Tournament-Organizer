import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";

/**
 * A ROOM WITH NOTHING TO EDIT SAYS WHY, in one look (design C, section 0.6; RD-01, section 3).
 *
 *   empty     one sentence; its act, when there is one, is in the dock
 *   waiting   what it waits for. With `loading`, four blank ruled lines stand where the rows will be: no shimmer, no spinner
 *   refused   the machine's own sentence with a warning edge, then the way out
 *   locked    a lock, the reason, the one way out. Never "To do", never "Setup locked"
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
  /** Waiting for the app itself, not for a person or a date. The words are for a screen reader; the eye sees the blank lines. */
  loading?: boolean;
}) {
  if (loading) {
    return (
      <div className="r-blank" data-room-state={kind} role="status" aria-busy="true">
        <span className="sr-only">{says}</span>
        {[0, 1, 2, 3].map((i) => (
          <i key={i} aria-hidden="true" />
        ))}
      </div>
    );
  }
  const icon = ICON[kind];
  return (
    <div className={`r-state is-${kind}`} data-room-state={kind} role={ROLE[kind]}>
      {icon && <Icon name={icon} />}
      <div className="r-state-words">
        <span>{says}</span>
        {wayOut && (
          <Link className="r-press" href={wayOut.href}>
            {wayOut.says}
          </Link>
        )}
      </div>
    </div>
  );
}
