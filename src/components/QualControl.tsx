"use client";
import { figureOr, readWhole } from "@/lib/domain/decimal-text";
import { useId, useState, useTransition } from "react";
import { setQualifyPerGroup, setQualifyMode } from "@/app/actions/tournament";
import { SaveState, useSaveStatus } from "./SaveState";
import { inWords, useCaughtUp } from "./useAction";
import { Icon } from "./Icon";
import { bringIntoView } from "@/lib/bring-into-view";
import { leaveOnEnter } from "@/lib/leave-on-enter";
import { mayHaveGoneThrough, type PressFailure } from "@/lib/press-in-words";

/**
 * Why an answer here was not kept: always words, also where the club sent none. Where its answer was lost nobody knows whether it was
 * kept, and a choice cannot be "pressed again" while it is marked, so it says what to do. The club may hold the new one while the old
 * one is marked again here, and only a reload shows which.
 */
function notKept({ error, failed }: { error?: string; failed?: PressFailure }, again: "Choose it" | "Leave the box"): string {
  if (failed === "no-signal") return `There is no signal, so that may not have been saved. ${again} again when the signal is back, or reload to see what the club holds.`;
  if (mayHaveGoneThrough(failed)) return `No answer came back that we can read, so that may or may not have been saved. ${again} again, or reload to see what the club holds.`;
  return error || "That didn't save.";
}
/** A choice is put back when it is not kept, so nothing is said of it being "still on this screen". */
const A_CHOICE = { nothingTyped: true };

export function QualControl({
  mode,
  perFlight,
  overall,
  locked = false,
  flightCount = 2,
  fieldSize = 0,
}: {
  mode: string;
  perFlight: number;
  overall: number;
  /**
   * Flights the field is in. With exactly one, "per flight" is the top N of
   * everybody — top 2 is a final — and the stroke cut beside it already says so
   * and disables the choice; this said nothing (2026-10-16). Zero is flights
   * not yet drawn, which is not the same. Defaults to two so a caller not yet
   * taught is unchanged.
   */
  flightCount?: number;
  /**
   * How many are entered. Top 16 overall of a field of ten is all ten — the
   * draw takes everybody and gives byes — and the screen said nothing (the
   * tournament director on the review panel, 2026-10-16). Zero: nobody yet.
   */
  fieldSize?: number;
  /** Setup is locked, which both actions refuse by throwing. */
  locked?: boolean;
}) {
  // Radio names unique to this control: they were fixed ("qmode", "qpf"), and a
  // closed round card stays in the page, so two knockout rounds put their radios
  // in one group (the UI/UX designer on the review panel).
  const gid = useId();
  const [m, setM] = useState<"overall" | "perFlight">(mode === "overall" ? "overall" : "perFlight");
  const [pf, setPf] = useState(perFlight);
  const [ov, setOv] = useState(overall);
  // What the club holds, as the newest screen says it: where that has changed, it is what is shown.
  const [held, setHeld] = useState({ mode, perFlight, overall });
  if (held.mode !== mode || held.perFlight !== perFlight || held.overall !== overall) {
    setHeld({ mode, perFlight, overall });
    if (held.mode !== mode) setM(mode === "overall" ? "overall" : "perFlight");
    if (held.perFlight !== perFlight) setPf(perFlight);
    if (held.overall !== overall) setOv(overall);
  }
  const [saving, startTransition] = useTransition();
  const caughtUp = useCaughtUp();
  /** Why the last answer was not kept. The draw is made from these, so a refusal is never left under a choice nobody stored. */
  const [refused, setRefused] = useState("");
  /** What the last answer did to a draw the players already hold. It is news and no refusal, and stays until the next press answers. */
  const [said, setSaid] = useState("");
  const answered = (res: { ok: boolean; error?: string; failed?: PressFailure; said?: string }, again: "Choose it" | "Leave the box") => {
    setRefused(res.ok ? "" : notKept(res, again));
    setSaid(res.ok ? (res.said ?? "") : "");
  };
  // Every one of these saves itself, the number when its box is left — said
  // beside them, as other self-saving controls do (`SaveState`).
  const saveStatus = useSaveStatus(saving, refused);
  // Every control below is disabled on this, so the lock rides along with it.
  const pending = saving || locked;

  const switchMode = (next: "perFlight" | "overall") => {
    const before = m;
    setM(next);
    startTransition(async () => {
      const res = await inWords(async () => caughtUp(await setQualifyMode(next, ov)), A_CHOICE);
      if (!res.ok) setM(before);
      answered(res, "Choose it");
    });
  };

  const chooseEach = (n: number) => {
    const before = pf;
    setPf(n);
    startTransition(async () => {
      const res = await inWords(async () => caughtUp(await setQualifyPerGroup(n)), A_CHOICE);
      if (!res.ok) setPf(before);
      answered(res, "Choose it");
    });
  };

  /** Always sent, whatever is in the box: never "nothing changed", which only the club can say. */
  const leaveOverall = () =>
    startTransition(async () => {
      const res = await inWords(async () => caughtUp(await setQualifyMode("overall", ov)));
      answered(res, "Leave the box");
      if (res.ok) return;
      // Refused by the club: the stored number is back. A press that failed leaves the one typed, to be left again.
      if (!("failed" in res)) setOv(overall);
    });

  return (
    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
      {/* No info button here on purpose. The "Qualification cut" heading
          immediately above this control already carries CUT_SCOPE_HELP, which
          explains per-flight versus overall in the same words. A second icon
          an inch away, saying the same thing, teaches people the icons are
          noise. */}
      <div className="seg" role="radiogroup" aria-label="Who qualifies for the knockout">
        <label className="seg-opt">
          <input type="radio" name={`${gid}-mode`} checked={m === "perFlight"} disabled={pending || (flightCount === 1 && m !== "perFlight")} onChange={() => switchMode("perFlight")} />
          Per flight
        </label>
        <label className="seg-opt">
          <input type="radio" name={`${gid}-mode`} checked={m === "overall"} disabled={pending} onChange={() => switchMode("overall")} />
          Overall
        </label>
      </div>
      {m === "perFlight" ? (
        <div className="seg" role="radiogroup" aria-label="Players from each flight">
          {[1, 2, 3].map((n) => (
            <label className="seg-opt" key={n}>
              <input
                type="radio"
                name={`${gid}-pf`}
                checked={pf === n}
                disabled={pending}
                onChange={() => chooseEach(n)}
              />
              Top {n}
            </label>
          ))}
        </div>
      ) : (
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
          <span className="text-muted">Top</span>
          <input
            className="input"
            type="number"
            min={1}
            style={{ width: 80 }}
            value={ov}
            disabled={pending}
            onChange={(e) => setOv(figureOr(readWhole(e.target.value), 1) || 1)}
            onKeyDown={leaveOnEnter}
            onBlur={leaveOverall}
          />
        </label>
      )}
      <SaveState status={saveStatus} />
      {refused && (
        <p className="form-error" role="alert" ref={bringIntoView} style={{ margin: 0, flexBasis: "100%" }}>
          <Icon name="warning-circle" /> {refused}
        </p>
      )}
      {said && (
        <p role="status" style={{ margin: 0, flexBasis: "100%", minWidth: 0, lineHeight: 1.5 }}>
          {said}
        </p>
      )}
      <GoThrough mode={m} perFlight={pf} overall={ov} flightCount={flightCount} fieldSize={fieldSize} />
    </div>
  );
}

/** What those answers make of this field, in words: how many go through and where the draw starts. Read by this control and by the Draw line of Rounds & formats. */
export function GoThrough({ mode: m, perFlight: pf, overall: ov, flightCount, fieldSize }: { mode: "overall" | "perFlight"; perFlight: number; overall: number; flightCount: number; fieldSize: number }) {
  return (
    <>
      {/* Said on the page, as the stroke cut says it — not in a tooltip. */}
      {/* ONE flight, drawn. None yet is not one: flights are usually drawn
          after the rounds are set, and a club planning groups then a knockout
          needs Per flight while there are none. */}
      {/* HOW BIG THE DRAW WILL BE (2026-10-16; the tournament director on the review
          panel: "a director sets Top 1, 2 or 3 blind"). */}
      {(() => {
        const n = m === "overall" ? Math.min(ov, fieldSize || ov) : flightCount > 0 ? pf * flightCount : 0;
        if (n < 2) return null;
        const sheet = 2 ** Math.ceil(Math.log2(n));
        const starts = sheet === 2 ? "a final" : sheet === 4 ? "the semi-finals" : sheet === 8 ? "the quarter-finals" : `a round of ${sheet}`;
        const byes = sheet - n;
        return (
          <span className="text-muted" style={{ fontSize: 13, flexBasis: "100%", lineHeight: 1.5 }}>
            {n} go through — the draw starts with {starts}
            {byes > 0 ? `, ${byes} ${byes === 1 ? "bye" : "byes"}` : ""}.
          </span>
        );
      })()}
      {m === "overall" && fieldSize > 0 && ov >= fieldSize && (
        <span className="text-muted" style={{ fontSize: 13, flexBasis: "100%", lineHeight: 1.5 }}>
          {fieldSize} {fieldSize === 1 ? "is" : "are"} entered, so everybody goes into the knockout.
        </span>
      )}
      {flightCount === 1 && (
        <span className="text-muted" style={{ fontSize: 13, flexBasis: "100%", lineHeight: 1.5 }}>
          {m === "perFlight"
            ? `The field is in one flight, so this takes the top ${pf} of everybody${pf === 2 ? " — a final" : ""}. Choose Overall to set how many play the knockout.`
            : "The field is in one flight, so a per-flight cut would be the same cut."}
        </span>
      )}
    </>
  );
}
