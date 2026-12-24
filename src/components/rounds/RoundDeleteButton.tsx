"use client";
import { removeStage } from "@/app/actions/tournament";
import { Icon } from "@/components/Icon";
import { useRemovedSaid } from "./RemovedSaid";
import type { RoundCtx } from "./use-round-ctx";

/** `words`: the press said in full ("Delete Round 1") instead of the bin, inside a round's own line. */
export function RoundDeleteButton({ ctx, words = false }: { ctx: RoundCtx; words?: boolean }) {
  const { stage, caughtUp, thisRound, deleteShut, setRemoveCost, setRemoveRefused, pending, startTransition } = ctx;
  const tellRemoved = useRemovedSaid();
  return (
    <>
<button
          type="button"
          className={words ? "r-press" : "btn btn-icon"}
          // Named for the round, in the house word: a screen reader heard
          // "Remove stage" on a screen where every other word says round.
          title={`Delete ${thisRound || "this round"}`}
          aria-label={`Delete ${thisRound || "this round"}`}
          // Not shut by the rounds rule's door: a press on a round with scores is answered in
          // words where it was ("Round 2 has scores. Clear them on Score entry first."), which a
          // greyed bin cannot say (J12, PR 7b). A completed tournament shuts it, as the setup lock does where no doors came.
          disabled={pending || deleteShut}
          onClick={() =>
            startTransition(async () => {
              // The server refuses when the round holds results, and asks when it holds money or
              // a draw, saying how much of each. An undrawn round still deletes on one press.
              setRemoveRefused("");
              const res = caughtUp(await removeStage(stage.id));
              tellRemoved(res?.said ?? "");
              if (res && "refused" in res && res.refused) setRemoveCost({ cards: 0, stakes: 0, records: 0, refused: res.refused });
              else if (res?.needsConfirm) setRemoveCost({ cards: res.cards ?? 0, stakes: res.stakes ?? 0, records: res.records ?? 0, drawn: res.drawn });
              // Refused outright — the rounds are locked — and said where the press was (PR 5b).
              else if (res && !res.ok && "error" in res) setRemoveRefused(res.error ?? "");
            })
          }
        >
          {words ? `Delete ${thisRound || "this round"}` : <Icon name="trash" />}
        </button>
    </>
  );
}
