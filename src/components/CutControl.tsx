"use client";
import { figureOr, readWhole } from "@/lib/domain/decimal-text";
import { useState, useTransition } from "react";
import { setStageCut, setStageCutScope, setStageCutTies } from "@/app/actions/tournament";
import { cutAdvancesEveryone, cutTieRuleOf, type CutTieRule, type CutLineKind } from "@/lib/domain/cut";
import { Icon } from "./Icon";
import { SaveState, useSaveStatus } from "./SaveState";
import { useCaughtUp } from "./useAction";
import { plural } from "@/lib/format";
import { leaveOnEnter } from "@/lib/leave-on-enter";
import { bringIntoView } from "@/lib/bring-into-view";

export function CutControl({
  formId,
  getStageId,
  roundLabel,
  enabled,
  mode,
  count,
  percent,
  scope,
  confirmedCount,
  flightCount = 1,
  locked = false,
  tiesGoThrough = false,
  tieRule = "ties",
  decidedOn = "card",
}: {
  /**
   * A cut that settles a tie for the last place the way `tieRule` says
   * (`cutLineOutcome`) — between two stroke rounds, or out of a round robin's
   * table (J31) — and offered here. Under the default, everyone level goes
   * through, which the count says so "2 of 5 advance" is not read as a promise
   * of exactly two.
   */
  tiesGoThrough?: boolean;
  /** "ties" | "playoff" | "countback" — the stored `Stage.cutTies`. */
  tieRule?: string;
  /** What "level" and "countback" mean here: a card's score, or a table's points and tie-breaks. */
  decidedOn?: CutLineKind;
  /** Setup is locked, which both cut actions refuse — see `SetupLocked`. */
  locked?: boolean;
  /** Stable id for radio/name grouping — doesn't need to be a real stage id yet. */
  formId: string;
  /** Resolves the stage to write to, creating it first if it doesn't exist yet. */
  getStageId: () => Promise<string>;
  /** e.g. "Round 2" once it exists, or "the next round" before it's created. */
  roundLabel: string;
  enabled: boolean;
  mode: string;
  count: number;
  percent: number;
  /** overall = one cut across the field; perFlight = the same cut inside each
   *  flight, which is how a flighted club event actually runs. */
  scope: string;
  confirmedCount: number;
  /** How many flights the field is divided into — decides what "top N" means. */
  flightCount?: number;
}) {
  const [on, setOn] = useState(enabled);
  const [m, setM] = useState(mode === "percent" ? "percent" : "count");
  const [n, setN] = useState(count);
  const [pct, setPct] = useState(percent);
  const [sc, setSc] = useState(scope === "perFlight" ? "perFlight" : "overall");
  const [ties, setTies] = useState<CutTieRule>(cutTieRuleOf(tieRule));
  const [saving, startTransition] = useTransition();
  const [refused, setRefused] = useState("");
  /** What the save did besides saving: a cut it could not make yet, and why (`setStageCut`). */
  const [said, setSaid] = useState("");
  const caughtUp = useCaughtUp();
  // "and anyone tied" only where the ties DO go through.
  const allTied = tiesGoThrough && ties === "ties";

  const commitTies = (next: CutTieRule) => {
    const before = ties;
    setTies(next);
    setRefused("");
    startTransition(async () => {
      const stageId = await getStageId();
      const res = caughtUp(await setStageCutTies(stageId, next));
      // A refusal (the setup lock) was caught up with and never said, and "Saved" showed beside it (B137-b).
      if (res && !res.ok) {
        setTies(before);
        setRefused(res.error ?? "That could not be changed.");
      }
    });
  };
  // The number saves when its box is left — said beside it, as every other
  // control that saves itself does (`SaveState`).
  const saveStatus = useSaveStatus(saving, refused);
  // Every control below is disabled on this, so the lock rides along with it.
  const pending = saving || locked;

  const commitScope = (next: string) => {
    const before = sc;
    setSc(next);
    setRefused("");
    startTransition(async () => {
      const stageId = await getStageId();
      const res = caughtUp(await setStageCutScope(stageId, next));
      if (res && !res.ok) {
        setSc(before);
        setRefused(res.error ?? "That could not be changed.");
      }
    });
  };

  const commit = (nextOn: boolean, nextMode: string, nextN: number, nextPct: number) => {
    setOn(nextOn);
    setM(nextMode);
    setN(nextN);
    setPct(nextPct);
    setRefused("");
    setSaid("");
    startTransition(async () => {
      const stageId = await getStageId();
      const res = caughtUp(await setStageCut(stageId, nextOn, nextMode, nextN, nextPct));
      // Refused (the setup lock, drawn before it): the box goes back and the reason is said under it
      // — it used to be caught up with and never said.
      if (res && !res.ok) {
        setOn(enabled);
        setRefused(res.error ?? "That could not be changed.");
      } else setSaid(res?.said ?? "");
    });
  };

  // Per flight, the cut is applied inside each flight — so "top 4" across
  // eight flights advances thirty-two players, not four. Showing the overall
  // number here would understate the next round's field by a factor of the
  // flight count.
  const flights = Math.max(1, flightCount);
  const perFlight = sc === "perFlight";
  const fieldPerBucket = perFlight ? Math.ceil(confirmedCount / flights) : confirmedCount;
  const bucketSurvivors =
    m === "percent"
      ? Math.max(1, Math.ceil((fieldPerBucket * pct) / 100))
      : Math.max(1, Math.min(n, fieldPerBucket || n));
  const survivors = perFlight
    ? Math.min(confirmedCount || bucketSurvivors * flights, bucketSurvivors * flights)
    : bucketSurvivors;

  // A cut whose number is as large as the field it filters passes everyone —
  // the organizer sees "16 of 16 advance" and has drawn a cut line that cuts
  // nobody. The default count is a fixed 16, so this is easy to hit on a small
  // field without noticing. For a per-flight cut the relevant size is the
  // largest flight, which an even split makes `fieldPerBucket`.
  const noOp =
    on &&
    cutAdvancesEveryone(
      { scope: perFlight ? "perFlight" : "overall", mode: m === "percent" ? "percent" : "count", count: n, percent: pct },
      confirmedCount,
      perFlight ? [fieldPerBucket] : undefined,
    );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
        <input type="checkbox" checked={on} disabled={pending} onChange={(e) => commit(e.target.checked, m, n, pct)} />
        Cut the field for {roundLabel}
      </label>
      {/* Outside the label, so the checkbox's name is not "… Saved". */}
      <SaveState status={saveStatus} />
      {refused && (
        <p role="alert" className="form-error" style={{ margin: 0, fontSize: 13 }} ref={bringIntoView}>
          {refused}
        </p>
      )}
      {said && (
        <p role="status" data-cut-said="" style={{ margin: 0, fontSize: 13, lineHeight: 1.55, overflowWrap: "anywhere" }}>
          <Icon name="warning-circle" /> {said}
        </p>
      )}
      {on && (
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <div className="seg" role="radiogroup" aria-label={`How the cut for ${roundLabel} is counted`}>
            <label className="seg-opt">
              <input
                type="radio"
                name={`cutmode-${formId}`}
                checked={m === "count"}
                disabled={pending}
                onChange={() => commit(on, "count", n, pct)}
              />
              Top N
            </label>
            <label className="seg-opt">
              <input
                type="radio"
                name={`cutmode-${formId}`}
                checked={m === "percent"}
                disabled={pending}
                onChange={() => commit(on, "percent", n, pct)}
              />
              Top N%
            </label>
          </div>
          {m === "count" ? (
            <input
              className="input"
              type="number"
              min={1}
              style={{ width: 90 }}
              value={n}
              aria-label={`Players who make the cut for ${roundLabel}`}
              disabled={pending}
              onChange={(e) => setN(figureOr(readWhole(e.target.value), 1) || 1)}
              onKeyDown={leaveOnEnter}
              onBlur={() => commit(on, m, n, pct)}
            />
          ) : (
            <input
              className="input"
              type="number"
              min={1}
              max={100}
              style={{ width: 90 }}
              value={pct}
              aria-label={`Percent of the field who make the cut for ${roundLabel}`}
              disabled={pending}
              onChange={(e) => setPct(figureOr(readWhole(e.target.value), 1) || 1)}
              onKeyDown={leaveOnEnter}
              onBlur={() => commit(on, m, n, pct)}
            />
          )}
          <div className="seg" role="radiogroup" aria-label={`Where the cut for ${roundLabel} applies`}>
            <label className="seg-opt">
              <input
                type="radio"
                name={`cutscope-${formId}`}
                checked={!perFlight}
                disabled={pending}
                onChange={() => commitScope("overall")}
              />
              Overall
            </label>
            <label className="seg-opt">
              <input
                type="radio"
                name={`cutscope-${formId}`}
                checked={perFlight}
                disabled={pending || flights < 2}
                onChange={() => commitScope("perFlight")}
              />
              Per flight
            </label>
          </div>
          <span className="text-muted" style={{ fontSize: 13 }}>
            {/* A RULE UNTIL THERE IS A FIELD. With nobody entered this read
                "16 and ties of 0 advance into Round 3" (2026-10-16) — a count
                of nothing, and "16 and ties of" read as one phrase. */}
            {confirmedCount === 0
              ? `The top ${m === "percent" ? `${pct}%` : n}${perFlight ? " in each flight" : ""}${allTied ? ", and anyone tied with the last place," : ""} play ${roundLabel}. Nobody is entered yet.`
              : perFlight
                ? `The top ${bucketSurvivors} in each of ${plural(flights, "flight")} play ${roundLabel} — ${survivors} of the ${confirmedCount} entered${allTied ? ", and anyone tied with a flight's last place" : ""}.`
                : `${survivors} of the ${confirmedCount} entered play ${roundLabel}${allTied ? ", and anyone tied with the last of them" : ""}.`}
            {/* Why "Per flight" is dead, in the sentence that is already here
                rather than in a `title` nobody on a phone can reach. The same
                pattern removed from the draw button, Teams & pairs and the tee
                sheet. */}
            {/* None drawn yet is not one flight (2026-10-16): on Rounds &
                formats the flights usually come later. */}
            {flightCount === 0
              ? " Flights are not drawn yet, so the cut is across the whole field."
              : flights < 2 && " The field is in one flight, so a per-flight cut would be the same cut."}
          </span>
        </div>
      )}
      {/* HOW A TIE FOR THE LAST PLACE IS SETTLED (2026-10-23). A committee
          states it in the terms of the competition, so it is chosen with the
          cut, before play — and locks with it. */}
      {on && tiesGoThrough && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div className="seg" role="radiogroup" aria-label={`How a tie for the last place in the cut for ${roundLabel} is settled`}>
            {(
              [
                ["ties", "Ties go through"],
                ["playoff", "Play-off"],
                ["countback", "Countback"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="seg-opt">
                <input
                  type="radio"
                  name={`cutties-${formId}`}
                  checked={ties === value}
                  disabled={pending}
                  onChange={() => commitTies(value)}
                />
                {label}
              </label>
            ))}
          </div>
          <span className="text-muted" style={{ fontSize: 13, lineHeight: 1.5 }}>
            {decidedOn === "table"
              ? ties === "ties"
                ? "A tie for the last place: everybody level on points goes through, so the field can be a little bigger than the number."
                : ties === "playoff"
                  ? "A tie for the last place: the players level on points play off, and you record who won before the next round is drawn. Nobody in the tie is out until you do."
                  : "A tie for the last place: the table's tie-breaks decide it, in the order set under Ties on this round. If they are still level, you draw lots and record who went through before the next round is drawn."
              : ties === "ties"
                ? "A tie for the last place: everybody level on that score goes through, so the field can be a little bigger than the number."
                : ties === "playoff"
                  ? "A tie for the last place: the players level on that score play off, and you record who won before the cut is made. Nobody in the tie is out until you do."
                  : "A tie for the last place: the better last round goes through when there are several, then its last 9 holes, the last 6, 3 and the last hole, on what the round is decided by (gross, net or points). If they are still level, you draw lots and record who went through before the cut is made."}
          </span>
        </div>
      )}
      {noOp && (
        // The cut is on but advances the whole field, so it does nothing. Said
        // plainly here rather than left for the organizer to infer from an
        // "N of N advance" line that reads like a working cut.
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 6,
            fontSize: 13,
            padding: "8px 10px",
            borderRadius: 8,
            background: "color-mix(in srgb, var(--color-accent) 10%, transparent)",
            border: "1px solid color-mix(in srgb, var(--color-accent) 35%, transparent)",
          }}
        >
          <Icon name="warning" style={{ marginTop: 1 }} />
          <span>
            This cut advances the whole {perFlight ? "flight" : "field"} — everyone gets through, so{" "}
            {roundLabel} plays the same field with or without it. Lower the {m === "percent" ? "percentage" : "number"} to
            cut anyone.
          </span>
        </div>
      )}
    </div>
  );
}
