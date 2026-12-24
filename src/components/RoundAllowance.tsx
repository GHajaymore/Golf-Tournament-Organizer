"use client";
import { useRef, useState } from "react";
import { saysChangedElsewhere, type PressKind } from "@/lib/domain/seen-figure";
import { FORM_MAY_NOT_HAVE_SAVED } from "@/lib/domain/typed-box";
import { mayHaveGoneThrough } from "@/lib/press-in-words";
import { SeenLine } from "./SeenLine";
import { useSeenFigures } from "./useStoredFacts";
import { bringIntoView } from "@/lib/bring-into-view";
import { typedAllowance } from "@/lib/domain/team";
import { allowanceSaid } from "@/lib/domain/allowance-words";
import { setStageAllowance, type TeamResult } from "@/app/actions/teams";
import { RescoreWarning, RESCORE_CONSEQUENCE } from "./RescoreWarning";
import FieldInfo from "@/components/FieldInfo";
import { Icon } from "./Icon";
import { useAction } from "./useAction";
import type { RoundAllowanceInfo } from "@/lib/round-allowance";
import { allowanceBackWords } from "@/lib/round-allowance-words";

/**
 * THE ALLOWANCE AN INDIVIDUAL NET ROUND PLAYS AT, and the control to change it.
 *
 * A team round has had this on its card for months (`RoundTeamScoring`). An
 * individual round had nothing: `Stage.handicapAllowance` was honoured wherever
 * a card is priced, and no screen could set it — while the organizer's guide
 * said "Change it per round under Handicaps for this round", which is the panel
 * that sets one PLAYER's handicap.
 *
 * It matters for exactly the clubs this app is for. The Rules of Handicapping,
 * Appendix C, give individual stroke play and Stableford 95% for a field of
 * thirty or more, and say a committee may use 100% for a smaller one. A society
 * of twelve could not.
 *
 * The same shape as the team panel's line, deliberately: a plain statement of
 * what the format recommends until somebody chooses to change it; the box
 * refuses "9o" and 0 in words beside it; a round with cards in is asked about
 * first, with the number of cards at stake; and the sentence itself comes from
 * `allowanceSaid`, which both panels read.
 */
export type { RoundAllowanceInfo } from "@/lib/round-allowance";

export function RoundAllowance({
  stageId,
  info,
  locked = false,
  door = null,
}: {
  stageId: string;
  info: RoundAllowanceInfo;
  /**
   * The allowance is shut — by the rounds rule's door (J12, PR 7b: a round of
   * recorded matches, or completed), handed in as a boolean beside the door's
   * sentence. The action refuses it in words, said under the box like any refusal.
   */
  locked?: boolean;
  /** Why it is shut, in the rounds rule's words (`roundDoors`), said under the line. */
  door?: string | null;
}) {
  const { pending: saving, error, setError, run, startTransition } = useAction();
  const pending = saving || locked;
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState("");
  /** The server asking before it re-scores: how many cards, the rounds rule's words, and how to go ahead. */
  const [asked, setAsked] = useState<{ cards: number; says?: string; call: (force: boolean) => Promise<TeamResult> } | null>(null);
  /**
   * WHAT THE PERSON SAW (D19-UNTOUCHED-BOX piece D; the Golf Product Lead's ruling of 22 Dec 2026, 7): the committee's figure as the
   * club stores it (0 for the recommendation) when Change was opened. Only a figure typed is sent; Save with the box untouched sends
   * nothing, so the figure it was opened with never goes over one another screen saved since.
   */
  const seen = useSeenFigures();
  const opened = useRef(0);
  const storedFigure = info.overridden ? info.allowance : 0;
  /** A press refused over a figure another screen changed: information, beside the box (rule 6). */
  const [seenWords, setSeenWords] = useState<string | null>(null);
  // The figure the editor was opened with, never the row drawn at the press: the box does not follow the props, so "Back to N%"
  // after a redraw would otherwise say it saw a figure the person was never shown. With how it was pressed (`PRESS_KINDS`), so a
  // refusal names this panel's own control: the box typed in, or its Back button. Asked about the cards and confirmed, it goes this
  // way again. After a lost answer the box stays open, and the next press has seen what was sent too.
  const send = async (figure: number, by: PressKind, force: boolean): Promise<TeamResult> => {
    const res = await seen.press({ sent: { allowance: figure }, shown: { allowance: opened.current } }, (saw) => setStageAllowance(stageId, figure, force, { saw, by }));
    return "failed" in res && mayHaveGoneThrough(res.failed) ? { ok: false, error: FORM_MAY_NOT_HAVE_SAVED } : res;
  };
  /** Refused over a figure another screen changed: the box shows the figure now in force, and the line says so. */
  const tookRefusal = (res: TeamResult): boolean => {
    if (res.ok || (!res.changed && !saysChangedElsewhere(res.error))) return false;
    const held = Number(res.changed?.allowance ?? storedFigure);
    seen.forget("allowance");
    opened.current = held;
    setTyped(String(held > 0 ? held : info.recommended));
    setSeenWords(res.error ?? null);
    return true;
  };

  // Its own body rather than `run`, as in `RoundTeamScoring`: `needsConfirm` is
  // the server asking a question, neither a success nor a refusal, and the box
  // closes only once the figure is actually saved.
  const save = (call: (force: boolean) => Promise<TeamResult>) =>
    startTransition(async () => {
      setError("");
      setAsked(null);
      setSeenWords(null);
      const res = await call(false);
      if (res.needsConfirm) {
        setAsked({ cards: res.cards ?? 0, says: res.says, call });
        return;
      }
      if (tookRefusal(res)) return;
      if (!res.ok) {
        setError(res.error ?? "Couldn't save that.");
        return;
      }
      setEditing(false);
    });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          Handicap allowance <b style={{ color: "var(--color-text)" }}>{info.allowance}%</b>
          {allowanceSaid({ allowance: info.allowance, recommended: info.recommended, overridden: info.overridden, isConvention: false })}
          <FieldInfo label="the handicap allowance">
            <p>
              The share of a player&rsquo;s course handicap that counts in this round. It is taken
              before the course handicap is rounded, and the result rounded once.
            </p>
            <p>
              The Rules of Handicapping recommend {info.recommended}% for a field of thirty or more.
              For a smaller field a committee may play at 100%.
            </p>
          </FieldInfo>
        </p>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ padding: "2px 10px", fontSize: 13 }}
          onClick={() => {
            setTyped(String(info.allowance));
            opened.current = storedFigure;
            // Put back, unless a press of it was never answered: the club may hold the figure sent, and that is still seen.
            if (!seen.unsure("allowance")) seen.forget("allowance");
            setError("");
            setSeenWords(null);
            setAsked(null);
            setEditing((o) => !o);
          }}
        >
          {editing ? "Cancel" : "Change"}
        </button>
      </div>
      {door && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          {door}
        </p>
      )}

      {editing && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <input
            className="input"
            inputMode="numeric"
            style={{ width: 90 }}
            value={typed}
            onChange={(e) => {
              seen.typed("allowance", opened.current);
              setTyped(e.target.value);
            }}
            aria-label="Handicap allowance percent"
          />
          <span className="text-muted" style={{ fontSize: 13 }}>% of course handicap</span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() => {
              // Nothing typed: nothing to send, and the box closes on the figure the club holds.
              if (!seen.isTyped("allowance")) {
                setEditing(false);
                return;
              }
              const read = typedAllowance(typed);
              save((force) => (read.ok ? send(read.percent, "typed", force) : Promise.resolve({ ok: false, error: read.error })));
            }}
          >
            Save
          </button>
          {info.overridden && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={pending}
              onClick={() => save((force) => send(0, "back", force))}
            >
              {`Back to ${allowanceBackWords({ shares: null, bestBall: null, recommended: info.recommended })}`}
            </button>
          )}
        </div>
      )}
      <SeenLine words={seenWords} />

      {asked && (
        <RescoreWarning
          cards={asked.cards}
          // The rounds rule's words: a term of the competition changed after play (Golf Pro, Q2).
          consequence={asked.says ?? RESCORE_CONSEQUENCE.allowanceIndividual}
          keepLabel={`${info.allowance}%`}
          pending={saving}
          onConfirm={() => {
            // Asked about the cards, and another screen changed the figure meanwhile: refused naming it (7b), said beside the box,
            // and the box stays open with it; `run` has nothing to say.
            let refusedOverUnseen = false;
            run(
              async () => {
                const res = await asked.call(true);
                refusedOverUnseen = tookRefusal(res);
                return refusedOverUnseen ? { ok: true } : res;
              },
              () => {
                setAsked(null);
                if (refusedOverUnseen) return;
                setEditing(false);
              },
            );
          }}
          onCancel={() => {
            setAsked(null);
            setEditing(false);
          }}
        />
      )}

      {/* Brought into view: the box often sits at the foot of a phone's screen, and round G245-1
          saw "0% is playing off scratch" refused out of view (2026-10-21). */}
      {error && (
        <p className="form-error" role="alert" ref={bringIntoView}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
    </div>
  );
}
