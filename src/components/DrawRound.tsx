"use client";
import { useState, useTransition } from "react";
import { generateNextRound } from "@/app/actions/tournament";
import { useCaughtUp } from "@/components/useAction";
import { bringIntoView } from "@/lib/bring-into-view";
import { cutTieRuleOf, cutTieRuleWords } from "@/lib/domain/cut";
import { generatesPairings } from "@/lib/stage-types";
import { Icon } from "@/components/Icon";
import dynamic from "next/dynamic";
import { PanelLoading, orNeedsSignal } from "@/components/LazyPanel";
import type { CutTieOnCard } from "@/components/CutReadyCard";

/**
 * THE TIE PANEL, LAZY AS ON ROUNDS & FORMATS (`rounds/shared.tsx` loads it the same way): it is behind a press and
 * is not part of a screen's first load. Declared here, not imported from `rounds/`, because this component is
 * mounted by Rounds & formats AND Tee times & draw, and a file of one screen's area may not import the other's
 * (`qa-framework.test.ts`, "imported by nothing outside that area").
 */
const CutTiePanel = dynamic(() => orNeedsSignal(() => import("./CutReadyCard").then((m) => m.CutTiePanel)), {
  ssr: false,
  loading: () => <PanelLoading />,
});



/**
 * ONE TIE QUESTION, ONE LINE (2026-10-16): the question, the rule in use in
 * words, and Change where there is a choice — which opens the control in place
 * and closes on Done. See "Ties" on the round card, and the review panel's
 * brief in docs/tiebreak-brief-2026-10-16.md.
 */
/**
 * DRAW THIS ROUND, ON THIS ROUND, ONCE THE TOURNAMENT IS LIVE (2026-10-16).
 * A round that follows another — a second round robin, a round after a cut —
 * is drawn from the field (or the survivors) when the committee is ready. It
 * was a button on the round BEFORE, shown from the day the tournament was made.
 */
export interface DrawRoundStage {
  id: string;
  type: string;
  /** Matches already drawn for the round. */
  matchCount: number;
  cutEnabled: boolean;
  /** ties | playoff | countback — how a tie for the last place is settled. */
  cutTies: string;
  /** A round robin's cut into this round, where its line falls in a tie the committee settles; null where there is none. */
  cutTie?: { feederId: string; ties: CutTieOnCard[] } | null;
}

/** Mounted on Rounds & formats and on Tee times & draw (R9b), which holds only these six facts of a round. */
export function DrawRound({ stage, label }: { stage: DrawRoundStage; label: string }) {
  const [pending, startTransition] = useTransition();
  const caughtUp = useCaughtUp();
  const [refused, setRefused] = useState<string | null>(null);
  // Drawing after a round robin makes the cut, which may draw a published knockout again: what became of it, in the server's words.
  const [said, setSaid] = useState("");
  // How many matches the press would remove, while the server's question is open (H7 F1).
  const [replacing, setReplacing] = useState<number | null>(null);
  const pairings = generatesPairings(stage.type);
  const drawn = stage.matchCount > 0;
  const tie = stage.cutTie;
  const draw = (replace: boolean) =>
    startTransition(async () => {
      setRefused(null);
      setSaid("");
      const res = caughtUp(await generateNextRound(stage.id, replace));
      const asks = !res.ok && "needsConfirm" in res;
      setReplacing(asks ? res.existing : null);
      if (!res.ok && !asks) setRefused(res.error);
      if (res.ok) setSaid(res.said ?? "");
    });
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ minHeight: 44 }}
          // Not gated on the lock: drawing a round is running the event. The server
          // refuses — in words, shown below — a redraw of a round with scores in.
          disabled={pending || replacing !== null}
          onClick={() => draw(false)}
        >
          <Icon name="arrows-clockwise" /> {pairings ? `${drawn ? "Redraw" : "Draw"} ${label}'s matches` : `Give out ${label}'s cards`}
        </button>
        {(stage.cutEnabled || drawn) && (
          <span className="text-muted" style={{ fontSize: 13 }}>
            {stage.cutEnabled ? "From the standings once the round before is complete." : "Redrawing replaces its matches."}
          </span>
        )}
      </div>
      {/* ASKED, WITH THE NUMBER, BEFORE ANYTHING DRAWN IS REMOVED: the same question, in the same words, as "Generate matches". */}
      {replacing !== null && (
        <div role="group" aria-label={`Replace ${label}'s matches?`} className="card elev-sm" style={{ gap: 8, borderLeft: "3px solid var(--color-accent)" }}>
          <span className="card-title" style={{ fontSize: 14 }}>Replace {label}&apos;s matches?</span>
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            {label} already has {replacing} {replacing === 1 ? "match" : "matches"}. Drawing it again removes{" "}
            {replacing === 1 ? "it" : "them"}
            {stage.cutEnabled ? " and draws the round from the standings as they are now." : " and draws the round afresh."}
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" style={{ minHeight: 44 }} disabled={pending} onClick={() => draw(true)}>
              Replace {replacing === 1 ? "it" : "them"}
            </button>
            <button type="button" className="btn btn-secondary" style={{ minHeight: 44 }} disabled={pending} onClick={() => setReplacing(null)}>
              Keep {replacing === 1 ? "it" : "them"}
            </button>
          </div>
        </div>
      )}
      {refused && (
        <p role="alert" style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
          <Icon name="warning-circle" /> Not drawn. {refused}
        </p>
      )}
      {said && (
        <p role="status" data-draw-said="" ref={bringIntoView} style={{ fontSize: 13, margin: 0 }}>
          {said}
        </p>
      )}
      {/* A TIE AT THE ROUND ROBIN'S LINE IS SETTLED HERE, ON THE ROUND IT
          DECIDES THE FIELD OF (J31): drawing it is what makes the cut, so the
          play-off or the draw by lot is recorded under the button that draws —
          where the refusal above says to record it. */}
      {tie?.ties.map((t) => (
        <CutTiePanel
          key={t.tied.join(",")}
          feederId={tie.feederId}
          tie={t}
          tieRule={cutTieRuleWords(cutTieRuleOf(stage.cutTies), "table")}
          decidedOn="table"
        />
      ))}
    </div>
  );
}
