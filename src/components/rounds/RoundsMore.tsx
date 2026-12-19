"use client";
import { useId, useState, type ReactNode } from "react";
import { SaveState } from "@/components/SaveState";
import { useRoundCtx, type RoundCardProps, type RoundCtx } from "./use-round-ctx";

/**
 * TODAY'S OWN CONTROLS, INSIDE A LINE OF ROUNDS & FORMATS (RD-08). Who keeps score, deadlines, the weekly sign-up, the side's handicaps
 * and the rest save by themselves and say their own refusals, so a line that holds one has Close and no Save. Nothing is written twice:
 * each is the component the screen had, given the round it is about.
 */
export interface PartRound {
  label: string;
  card: RoundCardProps;
}

/** One round's controls. Its state is the round's own (`useRoundCtx`), so another round is another copy. */
export function RoundPart({ card, children }: { card: RoundCardProps; children: (ctx: RoundCtx) => ReactNode }) {
  const ctx = useRoundCtx(card);
  return (
    <div className="r-part" data-round-part={card.stage.id}>
      {children(ctx)}
      <SaveState status={ctx.saveStatus} />
    </div>
  );
}

/** The same question of several rounds, one round at a time: a ten-week league is one list and one set of answers, never ten. */
export function OneRound({ rounds, start, above, children }: { rounds: readonly PartRound[]; start: string | null; above?: ReactNode; children: (ctx: RoundCtx) => ReactNode }) {
  const fid = useId();
  const [picked, setPicked] = useState(start);
  const round = rounds.find((r) => r.card.stage.id === picked) ?? rounds[0];
  if (!round) return <>{above}</>;
  return (
    <>
      {above}
      {rounds.length > 1 && (
        <>
          <label className="cr-label" htmlFor={fid}>
            Which round?
          </label>
          <select id={fid} className="input" value={round.card.stage.id} onChange={(e) => setPicked(e.target.value)}>
            {rounds.map((r) => (
              <option key={r.card.stage.id} value={r.card.stage.id}>
                {r.label}
              </option>
            ))}
          </select>
        </>
      )}
      <RoundPart key={round.card.stage.id} card={round.card}>
        {children}
      </RoundPart>
    </>
  );
}
