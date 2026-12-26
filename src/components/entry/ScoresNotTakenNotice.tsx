"use client";
import { DrawnAgainNote } from "@/components/DrawnAgainNote";
import { Icon } from "@/components/Icon";
import { useAction } from "@/components/useAction";
import { dismissScoresNotTaken } from "@/app/actions/tournament";
import type { ScoresNotTaken } from "@/lib/services/scores-not-taken";

const LINE = { margin: 0, fontSize: 14, lineHeight: 1.5, overflowWrap: "anywhere" } as const;

/**
 * SCORES A PHONE SENT FOR A PLAYER IT NO LONGER KEEPS SCORE FOR (Golf Product Lead, 23 Dec 2026), at the top of the round's cards until
 * somebody on the staff has read them. None of them is on a card: the club has the figures, asks the player, and enters them.
 *
 * "Got it" puts the notice away and nothing else: the lines stay in Recent changes.
 */
export function ScoresNotTakenNotice({ stageId, about, opens, onOpen }: { stageId: string; about: ScoresNotTaken[]; /** The players with a card below. */ opens: readonly string[]; onOpen: (playerId: string) => void }) {
  const { pending, error, run } = useAction();
  const [first, ...others] = about;
  if (!first) return null;
  const press = (p: ScoresNotTaken) =>
    p.opens && opens.includes(p.playerId) ? (
      <button type="button" className="btn btn-name btn-primary" style={{ alignSelf: "flex-start" }} onClick={() => onOpen(p.playerId)}>
        {`Open ${p.name}'s card`}
      </button>
    ) : null;
  return (
    <DrawnAgainNote lines={[...first.lines, first.tail]}>
      {press(first)}
      {others.map((p) => (
        <div key={p.playerId} style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
          {[...p.lines, p.tail].map((line) => (
            <p key={line} style={LINE}>{line}</p>
          ))}
          {press(p)}
        </div>
      ))}
      <button
        type="button"
        className="btn btn-secondary"
        style={{ alignSelf: "flex-start" }}
        disabled={pending}
        onClick={() => run(() => dismissScoresNotTaken(stageId, about.flatMap((p) => p.lines)))}
      >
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
