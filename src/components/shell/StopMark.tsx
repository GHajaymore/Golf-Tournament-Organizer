import { Icon } from "@/components/Icon";
import type { ShellState } from "@/lib/nav-shell";

/**
 * A STOP'S MARK. Two facts, both in the shape, so neither needs colour: a SQUARE is required and a CIRCLE is optional; and the
 * state is filled with a tick (Done), ringed with a dot (Now), a bar over a dot (Needs you), empty (To do), dashed (Optional),
 * struck (Not used) or a lock (Locked). The word beside it says it again (`STATE_WORD`).
 */
export function StopMark({ state, required }: { state: ShellState; required: boolean }) {
  return (
    <span className="sh-mark" data-state={state} data-required={required ? "" : undefined} aria-hidden="true">
      {state === "done" && <Icon name="check" weight="bold" />}
      {state === "locked" && <Icon name="lock-simple" />}
    </span>
  );
}
