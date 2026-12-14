"use client";
import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { settleFirstPlace } from "@/app/actions/first-place";
import { ENDED_AT_MAX, firstPlaceLine, SAY_AGAIN, type FirstPlace, type PlayoffAnswer } from "@/lib/domain/first-place";
import { pressFailure } from "@/lib/domain/shown-event";
import { Icon } from "./Icon";

/** The answer that takes a play-off back, as a choice beside the names: the countback again, or a final's two sharing it. */
const COUNTBACK = "countback";

/**
 * WHO IS FIRST, WHERE SOMEBODY WAS LEVEL FOR IT (ruling 1, 14 Dec 2026): one line for the tournament and one for each
 * flight, in the box that makes the results final, with ONE quiet press for all of them. Nobody level: it is not mounted.
 *
 * The question and its Save are one thing at a time: while it is open, the box's own presses are put away (`onAsking`), so
 * the results are never made final over an answer that was chosen and not saved.
 */
export function FirstPlaceSettle({
  places,
  canSettle,
  asking,
  onAsking,
}: {
  places: readonly FirstPlace[];
  /** The organizer. An assistant reads the lines. */
  canSettle: boolean;
  asking: boolean;
  onAsking: (asking: boolean) => void;
}) {
  const id = useId();
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [ended, setEnded] = useState<Record<string, string>>({});
  const [refused, setRefused] = useState("");

  const settled = places.some((p) => p.playoff);
  const stale = places.some((p) => p.stale);
  const close = () => {
    setChosen({});
    setEnded({});
    setRefused("");
    onAsking(false);
  };
  const winnerOf = (p: FirstPlace) => chosen[p.groupId] ?? p.playoff?.winner.id ?? "";
  const endedOf = (p: FirstPlace) => ended[p.groupId] ?? p.playoff?.endedAt ?? "";

  const save = () => {
    setRefused("");
    const answers = places.flatMap((p): PlayoffAnswer[] => {
      const winner = winnerOf(p);
      if (!winner || (winner === (p.playoff?.winner.id ?? "") && endedOf(p) === (p.playoff?.endedAt ?? ""))) return [];
      return [{ groupId: p.groupId, winnerId: winner === COUNTBACK ? "" : winner, endedAt: winner === COUNTBACK ? "" : endedOf(p) }];
    });
    if (answers.length === 0) {
      if (settled && !stale) close();
      else setRefused("Choose who won the play-off.");
      return;
    }
    startTransition(async () => {
      try {
        const res = await settleFirstPlace(answers);
        if (!res.ok) {
          setRefused(res.error);
          return;
        }
        close();
        router.refresh();
      } catch (e) {
        setRefused(pressFailure(e, "That could not be saved. Check the connection and try again."));
      }
    });
  };

  return (
    <div data-first-place="" style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8, minWidth: 0, overflowWrap: "anywhere" }}>
      {places.map((p) => (
        <p key={p.groupId} data-first-place-line="" style={{ margin: 0 }}>
          {firstPlaceLine(p)}
        </p>
      ))}
      {stale && (
        <p style={{ margin: 0, fontWeight: 600 }}>
          {SAY_AGAIN}
        </p>
      )}
      {canSettle && !asking && (
        <button type="button" className="btn btn-ghost" style={{ alignSelf: "flex-start", minHeight: 44 }} onClick={() => onAsking(true)}>
          {settled ? "Change" : "Settled by a play-off?"}
        </button>
      )}
      {canSettle && asking && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
          {places.map((p) => (
            <fieldset key={p.groupId} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
              <legend style={{ fontWeight: 600, padding: 0 }}>
                {p.label ? `${p.label}: who won the play-off?` : "Who won the play-off?"}
              </legend>
              {[...p.level.map((who) => ({ id: who.id, says: `${who.name}, ${p.score}` })), ...(p.playoff ? [{ id: COUNTBACK, says: p.ofAFinal ? "They share first place" : "Use countback" }] : [])].map((c) => (
                <label key={c.id} style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 44, cursor: "pointer" }}>
                  <input
                    type="radio"
                    name={`${id}-${p.groupId}`}
                    checked={winnerOf(p) === c.id}
                    disabled={busy}
                    onChange={() => setChosen((was) => ({ ...was, [p.groupId]: c.id }))}
                  />
                  <span style={{ minWidth: 0 }}>{c.says}</span>
                </label>
              ))}
              <label style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 4 }}>
                <span>Where it ended (optional)</span>
                <input
                  className="input"
                  value={endedOf(p)}
                  maxLength={ENDED_AT_MAX}
                  placeholder="2nd extra hole"
                  disabled={busy || winnerOf(p) === COUNTBACK}
                  onChange={(e) => {
                    const { value } = e.target;
                    setEnded((was) => ({ ...was, [p.groupId]: value }));
                  }}
                />
              </label>
            </fieldset>
          ))}
          {refused && (
            <p role="alert" className="form-error" style={{ margin: 0 }}>
              <Icon name="warning-circle" /> {refused}
            </p>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
              Save
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
