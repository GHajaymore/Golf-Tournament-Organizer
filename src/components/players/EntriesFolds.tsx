"use client";
import { useId, useState, type ReactNode } from "react";
import { DisqualifyPanel } from "@/components/DisqualifyPanel";
import { Icon } from "@/components/Icon";
import { RecentChanges } from "@/components/RecentChanges";
import { WithdrawnList } from "@/components/WithdrawnList";
import { COMMITTEE_RULING, NO_FIELD_CHANGES, RECENT_FIELD_CHANGES, foldsAfterPublishing, withdrawnTitle } from "@/lib/domain/entries-terms";
import type { RecentChange } from "@/lib/services/recent-changes";
import "./entries-terms.css";

/**
 * THE THREE FOLDS UNDER THE FIELD, AFTER PUBLISHING (S3 of K7, piece E5; the design of 27 Dec 2026, section 2 G): who withdrew (with
 * Put back), the committee's ruling, and who came and went. Today's three components, mounted as they are (`WithdrawnList`,
 * `DisqualifyPanel`, `RecentChanges`): what is new is only that each is folded, closed on arrival, under a line that says what it is.
 *
 * Which folds there are is `foldsAfterPublishing`: none before publishing, and no empty "Withdrawn". A fold's inside is drawn only
 * while it is open. The line is the kit's (`r-more`), a finger high.
 */
export interface EntriesFoldsProps {
  /** Published to players (launched): only then is there anything to withdraw from or rule on. */
  published: boolean;
  withdrawn: Array<{ id: string; name: string }>;
  /** Why nobody can be put back now (`doors.reinstate`), or null. */
  reinstateDoor: string | null;
  /** What `DisqualifyPanel` is handed, or null where the room draws no ruling. */
  ruling: { field: Array<{ id: string; name: string; holds?: string }>; disqualified: Array<{ id: string; name: string }>; season: string | null } | null;
  /** The field's lines of the audit log (`recentChanges(…, { only: "field" })`). */
  changes: RecentChange[];
  locale: string;
}

function Fold({ title, open, onTurn, children }: { title: string; open: boolean; onTurn: () => void; children: ReactNode }) {
  const region = useId();
  return (
    <div className="r-more e-fold">
      <button type="button" className="r-more-press e-fold-press" aria-expanded={open} aria-controls={region} onClick={onTurn}>
        <span className="r-more-words">
          <span className="r-more-title">{title}</span>
        </span>
        <Icon name={open ? "caret-up" : "caret-down"} />
      </button>
      <div id={region} className="r-more-rows e-fold-inside" hidden={!open}>
        {open && children}
      </div>
    </div>
  );
}

export function EntriesFolds({ published, withdrawn, reinstateDoor, ruling, changes, locale }: EntriesFoldsProps) {
  /** Which folds are open: as they were left, for the visit and no longer. */
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const turn = (fold: string) => setOpen((was) => ({ ...was, [fold]: !was[fold] }));
  const folds = foldsAfterPublishing({ published, withdrawn: withdrawn.length, withdrawnOpen: Boolean(open.withdrawn) });
  return (
    <>
      {folds.includes("withdrawn") && (
        <Fold title={withdrawnTitle(withdrawn.length)} open={Boolean(open.withdrawn)} onTurn={() => turn("withdrawn")}>
          <WithdrawnList withdrawn={withdrawn} door={reinstateDoor} />
        </Fold>
      )}
      {folds.includes("ruling") && ruling && (
        <Fold title={COMMITTEE_RULING} open={Boolean(open.ruling)} onTurn={() => turn("ruling")}>
          <DisqualifyPanel field={ruling.field} disqualified={ruling.disqualified} season={ruling.season} />
        </Fold>
      )}
      {folds.includes("changes") && (
        <Fold title={RECENT_FIELD_CHANGES} open={Boolean(open.changes)} onTurn={() => turn("changes")}>
          <RecentChanges title={RECENT_FIELD_CHANGES} empty={NO_FIELD_CHANGES} rows={changes} locale={locale} showKind={false} />
        </Fold>
      )}
    </>
  );
}
