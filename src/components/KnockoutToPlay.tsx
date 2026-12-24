"use client";
import { useState, useTransition } from "react";
import { recordTieResult } from "@/app/actions/tournament";
import type { PlayBy } from "@/lib/domain/knockout-play-by";
import { Icon } from "./Icon";
import { ReportAnswered, useLastAnswer } from "./ReportAnswered";
import { inWords } from "./useAction";
import { bringIntoView } from "@/lib/bring-into-view";

export interface ToPlayTie {
  key: string;
  a: { id: string; name: string };
  b: { id: string; name: string };
}

export interface ToPlayGroup {
  draw: string;
  round: string;
  playBy: PlayBy | null;
  ties: ToPlayTie[];
}

const HOW = [
  { key: "played", label: "Played" },
  { key: "conceded", label: "Conceded" },
  { key: "walkover", label: "Walkover" },
  { key: "withdrawn", label: "Withdrawn" },
] as const;

/**
 * "TO PLAY" — what the secretary's Bracket screen opens on (the panel,
 * 2026-10-23): every tie that can be played now, round by round in draw order,
 * each with its round's play-by date and "Overdue" written out once the club's
 * day is past it, and its result entered right there: who won, how (played,
 * with the margin; conceded; walkover; withdrawn), Record result.
 *
 * A result is sent with the tie's key AND its two players (`recordTieResult`),
 * so it lands on that tie or is refused — never on whatever now stands in its
 * place. It says too that the list showed no winner there (`showed`): a tie is
 * on this list only while it has none, and one recorded since stands. What was recorded is said back in a sentence naming the round and both
 * players, and kept at the top of the list while the screen is open. So is what
 * the press did to the draw, where it was owed a check and was made again. What a
 * player's report said that the result answered follows it, until the next answer.
 */
export function KnockoutToPlay({ groups, waiting }: { groups: ToPlayGroup[]; waiting: number }) {
  const [said, setSaid] = useState<string[]>([]);
  const [draw, setDraw] = useState("");
  const last = useLastAnswer();
  const ties = groups.reduce((n, g) => n + g.ties.length, 0);
  return (
    <section aria-labelledby="to-play-head" className="card elev-sm" style={{ display: "grid", gap: 14 }}>
      <div>
        <h2 id="to-play-head" style={{ fontFamily: "var(--font-heading)", fontSize: 18, margin: 0 }}>
          To play
        </h2>
        <p className="text-muted" style={{ margin: "4px 0 0", fontSize: 13.5, lineHeight: 1.5 }}>
          {ties === 0
            ? waiting > 0
              ? `Nothing can be played yet: ${waiting} ${waiting === 1 ? "tie waits" : "ties wait"} on a result before ${waiting === 1 ? "it" : "them"}.`
              : "Every tie has a result."
            : `${ties} ${ties === 1 ? "tie is" : "ties are"} ready to play.${waiting > 0 ? ` ${waiting} more ${waiting === 1 ? "waits" : "wait"} on a result before ${waiting === 1 ? "it" : "them"}.` : ""}`}
        </p>
      </div>
      {said.length > 0 && (
        <ul aria-label="Just recorded" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 4 }}>
          {said.map((s) => (
            <li key={s} style={{ fontSize: 13.5, display: "flex", gap: 6, alignItems: "center" }}>
              <Icon name="check-circle" weight="fill" /> Recorded — {s}.
            </li>
          ))}
        </ul>
      )}
      <ReportAnswered words={last.words} />
      {draw && (
        <p role="status" data-draw-said="" style={{ margin: 0, fontSize: 14, lineHeight: 1.5, overflowWrap: "anywhere" }} ref={bringIntoView}>
          {draw}
        </p>
      )}
      {groups.map((g) => (
        <div key={`${g.draw}|${g.round}`} style={{ display: "grid", gap: 8 }}>
          <h3 style={{ fontSize: 14.5, margin: 0 }}>
            {g.draw ? `${g.draw} · ` : ""}
            {g.round}
            {g.playBy && (
              <span style={{ fontWeight: 400 }}>
                {" "}
                · Play by {g.playBy.words}
                {g.playBy.overdue && <strong style={{ color: "var(--color-danger)" }}> · Overdue</strong>}
              </span>
            )}
          </h3>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
            {g.ties.map((t) => (
              <TieRow key={t.key} tie={t} onSaid={(s) => setSaid((x) => [s, ...x.filter((y) => y !== s)].slice(0, 6))} onDraw={setDraw} onAnswer={last.answered} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function TieRow({ tie, onSaid, onDraw, onAnswer }: { tie: ToPlayTie; onSaid: (s: string) => void; onDraw: (s: string) => void; onAnswer: (report: string) => void }) {
  const [pending, start] = useTransition();
  const [winner, setWinner] = useState("");
  const [how, setHow] = useState<(typeof HOW)[number]["key"]>("played");
  const [margin, setMargin] = useState("");
  const [refused, setRefused] = useState("");
  const pair = `${tie.a.name} v ${tie.b.name}`;
  /*
   * EACH TIE IS ITS OWN FORM, AND ITS BUTTON RECORDS (round bracket-defaults-2,
   * 2026-10-31). The rows once shared the list's one card, so "the card's Save"
   * was the FIRST row's: a winner chosen in the third row and saved from the
   * card was refused "Choose who won." in the first row, off the screen. A row
   * is a form now — its button, its Enter and its refusal are its own — and the
   * button says what it does: it RECORDS a result that moves the draw on and
   * takes the tie off this list (it is changed on the draw, not here), which is
   * not a setting saved and shown again.
   */
  const save = () =>
    start(async () => {
      if (!winner) {
        setRefused("Choose who won.");
        return;
      }
      const r: Awaited<ReturnType<typeof recordTieResult>> = await inWords(() => recordTieResult({ key: tie.key, players: [tie.a.id, tie.b.id], winnerId: winner, how, margin, showed: "" }));
      onAnswer(r.report ?? "");
      if (r.ok && r.said) {
        setRefused("");
        onSaid(r.said);
        if (r.draw) onDraw(r.draw);
      } else setRefused(r.error ?? "That result could not be recorded.");
    });
  return (
    <li data-tie-row={tie.key} style={{ border: "1px solid var(--color-divider)", borderRadius: 8, padding: "8px 12px" }}>
      <form
        aria-label={`Result, ${pair}`}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        style={{ display: "grid", gap: 6, margin: 0 }}
      >
      <fieldset style={{ border: 0, margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: "4px 16px", alignItems: "center" }}>
        <legend style={{ fontWeight: 600, fontSize: 14, padding: 0, marginBottom: 2 }}>{pair}</legend>
        {[tie.a, tie.b].map((p) => (
          <label key={p.id} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 14, minHeight: 44 }}>
            <input type="radio" name={`won-${tie.key}`} value={p.id} checked={winner === p.id} onChange={() => setWinner(p.id)} />
            {p.name} won
          </label>
        ))}
      </fieldset>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <select
          className="input"
          aria-label={`How it was settled, ${pair}`}
          value={how}
          onChange={(e) => setHow(e.target.value as typeof how)}
          style={{ minHeight: 44, width: "auto" }}
        >
          {HOW.map((h) => (
            <option key={h.key} value={h.key}>
              {h.label}
            </option>
          ))}
        </select>
        {how === "played" && (
          <input
            className="input"
            aria-label={`Margin, ${pair}`}
            placeholder="Margin e.g. 3&2"
            value={margin}
            onChange={(e) => setMargin(e.target.value)}
            // Enter, as a person finishing a figure presses, submits the row's form.
            style={{ minHeight: 44, width: 140 }}
          />
        )}
        <button type="submit" className="btn btn-primary" style={{ minHeight: 44 }} disabled={pending}>
          Record result
        </button>
      </div>
      {refused && (
        // Brought into view as it appears: on a phone the row's buttons wrap and the
        // refusal lands below the bottom edge, where the press cannot see it.
        <p key={refused} className="form-error" role="alert" style={{ margin: 0 }} ref={bringIntoView}>
          {refused}
        </p>
      )}
      </form>
    </li>
  );
}
