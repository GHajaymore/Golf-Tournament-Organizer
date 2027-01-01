"use client";
import type { TeeSheet } from "@/lib/domain/tee-sheet";
import { playerMoveOptions, type SheetMove, type SlotLocks } from "@/lib/domain/tee-sheet-moves";

/**
 * "MOVE ANN TO…": every group with room, then each full one with its players under it, to change places with one of them. A group that
 * has begun is listed with its reason and cannot be chosen. One choice is one move; what is done with it is the caller's.
 */
export function MoveTo({ player, sheet, field, locks, nameOf, shut, onMove }: {
  player: { id: string; name: string };
  sheet: TeeSheet;
  field: ReadonlySet<string>;
  locks: SlotLocks;
  nameOf: (id: string) => string;
  shut: boolean;
  onMove: (move: SheetMove) => void;
}) {
  const groups = playerMoveOptions(sheet, player.id, field, locks);
  const called = (g: { name: string; time: string }) => (g.time ? `${g.name}, ${g.time}` : g.name);
  return (
    <select
      aria-label={`Move ${player.name} to`}
      className="input t-move"
      value=""
      disabled={shut}
      onChange={(e) => {
        const [kind, to] = [e.target.value.slice(0, 2), e.target.value.slice(2)];
        const group = groups.find((g) => String(g.index) === to);
        if (kind === "s:") onMove({ kind: "swap", a: player.id, b: to });
        else if (group) onMove({ kind: "player", playerId: player.id, toGroup: group.index });
      }}
    >
      <option value="">{`Move ${player.name} to…`}</option>
      {groups.filter((g) => !g.disabled).map((g) => (
        <option key={g.index} value={`g:${g.index}`}>{`${called(g)} · ${g.players} ${g.players === 1 ? "player" : "players"}`}</option>
      ))}
      {groups.filter((g) => g.disabled && !locks[g.index]).map((g) => (
        <optgroup key={g.index} label={`${called(g)} is full. Swap with:`}>
          {sheet.groups[g.index].playerIds.filter((id) => field.has(id)).map((id) => (
            <option key={id} value={`s:${id}`}>{nameOf(id)}</option>
          ))}
        </optgroup>
      ))}
      {groups.filter((g) => locks[g.index]).map((g) => (
        <option key={g.index} value={`x:${g.index}`} disabled>{`${g.name} — ${locks[g.index]}`}</option>
      ))}
    </select>
  );
}
