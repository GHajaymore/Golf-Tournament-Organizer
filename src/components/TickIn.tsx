"use client";
import { tickIn } from "@/lib/domain/pot-entry";

/**
 * TICK IN ONE PERSON WHO ASKED TO JOIN A GAME: the one control for every pot that has one (a side game, a contest, a skins game).
 * Its words are `tickIn`'s, and it carries no money figure (Golf, "Piece D: four more" 2): TourneyHQ records who is in a game and
 * what it is played for; it never takes or moves money.
 */
export function TickIn({ name, disabled, onClick }: { name: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="btn btn-secondary touch-target" disabled={disabled} style={{ fontSize: 13, padding: "6px 12px" }} onClick={onClick}>
      {tickIn(name)}
    </button>
  );
}
