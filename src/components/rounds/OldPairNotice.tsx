"use client";
import { DrawnAgainNote } from "@/components/DrawnAgainNote";
import { Icon } from "@/components/Icon";
import { useAction } from "@/components/useAction";
import { dismissOldPairNotice } from "@/app/actions/tournament";

/**
 * WHAT A PHONE SENT FOR THE PAIR THIS MATCH HAD BEFORE (n13, 23 Dec 2026). None of it was saved and the player was told the
 * club knows, so the club is told here, on the round that was drawn again, until somebody on the staff has read it.
 *
 * "Got it" puts the notice away and nothing else: the lines stay in Recent changes.
 */
export function OldPairNotice({ stageId, sent }: { stageId: string; sent: { lines: string[]; tail: string | null } }) {
  const { pending, error, run } = useAction();
  if (sent.lines.length === 0) return null;
  return (
    <DrawnAgainNote lines={[...sent.lines, ...(sent.tail ? [sent.tail] : [])]}>
      <button type="button" className="btn btn-secondary" style={{ alignSelf: "flex-start" }} disabled={pending} onClick={() => run(() => dismissOldPairNotice(stageId))}>
        Got it
      </button>
      {error && (
        <p className="form-error" style={{ margin: 0 }}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
    </DrawnAgainNote>
  );
}
