"use client";
import { useId, useState, useTransition } from "react";
import { setSingleMatchRule, createSingleMatch } from "@/app/actions/tournament";
import { idsForKind, type DrawnMatch, type SingleMatchRule } from "@/lib/domain/single-match";
import { Icon } from "./Icon";
import { InfoOrFace } from "@/components/setup/InfoOrFace";
import { useCaughtUp } from "./useAction";

/**
 * Who plays a Single Match Stage.
 *
 * The stage has always been in the picker and never done anything, because
 * nothing created its match. This is the missing half: the organizer says HOW
 * the two players are chosen, and the pairing is worked out from the standings
 * as they stand when the round opens.
 *
 * The resolved pairing is shown before it is committed — "Halloran v Nair" —
 * because the whole point of a derived pairing is that it can still change,
 * and a committee wants to see who it currently means before they say yes.
 * When it cannot be resolved yet, the reason is shown instead of an empty box,
 * because "waiting on the earlier rounds" is the ordinary state for most of a
 * tournament rather than something going wrong.
 */
export function SingleMatchRulePicker({
  stageId,
  rule,
  ruleLabel,
  problem,
  aName,
  bName,
  matchId,
  drawn,
  rounds,
  players,
  locked,
  redesign = false,
}: {
  /** True on the redesigned Rounds & formats, which draws the explanation behind an ⓘ (`InfoOrFace`); today's screen leaves it off. */
  redesign?: boolean;
  stageId: string;
  rule: SingleMatchRule | null;
  ruleLabel: string;
  /** Why there is no pairing yet, from the resolver. Empty when there is one. */
  problem: string;
  aName: string;
  bName: string;
  matchId: string | null;
  /** What to say of the match already made when the rule no longer gives it (`drawnMatch`); null when it does. */
  drawn: DrawnMatch | null;
  /** The other rounds, for "winner of X against winner of Y". */
  rounds: Array<{ id: string; label: string }>;
  players: Array<{ id: string; name: string }>;
  /**
   * Setup is locked. Only the RULE follows it — `setSingleMatchRule` is setup
   * and refuses a locked tournament. Creating the match does not: it is made
   * once the rule resolves, which is during the event (Ajay, 2026-09-27).
   */
  locked?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const caughtUp = useCaughtUp();
  const [error, setError] = useState("");
  // Ties each picker to its label: "First player", "Against" and the rest had no accessible name.
  const uid = useId();
  /**
   * NULL until a rule is actually stored or the organizer picks one.
   *
   * This was `rule?.kind ?? "seeds"`, which made the editor invent an answer.
   * With nothing saved, the segmented control highlighted "From the
   * standings", the seed dropdowns rendered showing "1st in the standings"
   * against "2nd" — and directly beneath, read off the STORED rule, the box
   * said "No pairing set · This round has no pairing rule set". The screen
   * displayed a fully specified pairing and told you it did not exist, in the
   * same breath. An organizer reads the top half, concludes it is configured,
   * and moves on; the match never gets made.
   *
   * A default here is not a convenience, it is a claim about data that is not
   * there. Same reason the sign-up kind question has no default: silently
   * answering a question nobody answered is worse than leaving it open.
   */
  const [kind, setKind] = useState<SingleMatchRule["kind"] | null>(rule?.kind ?? null);

  const save = (next: { kind: string; a: string | number; b: string | number }) =>
    startTransition(async () => {
      setError("");
      const res = caughtUp(await setSingleMatchRule(stageId, next));
      if (!res.ok) setError(res.error ?? "Couldn't save that pairing.");
    });

  const others = rounds.filter((r) => r.id !== stageId);

  /**
   * Why a rule cannot be used yet, or "" when it can.
   *
   * The other half of the same bug. Clicking "Winners of two rounds" with
   * fewer than two other rounds used to call `setKind` and then fall through
   * every save branch — so the control showed the rule as chosen and nothing
   * was ever written, which is exactly the state this component was displaying
   * wrongly in the first place. Refuse with the reason instead of selecting
   * something that cannot be stored.
   */
  const unavailable = (k: SingleMatchRule["kind"]): string => {
    if (k === "stage-winners" && others.length < 2) {
      return "That needs at least two other rounds to take the winners from — this tournament has " +
        `${others.length}.`;
    }
    if (k === "named" && players.length < 2) {
      return "That needs at least two players in the field to choose between.";
    }
    return "";
  };
  const seedA = rule?.kind === "seeds" ? rule.a : 1;
  const seedB = rule?.kind === "seeds" ? rule.b : 2;
  // Each kind's OWN ids, never "whatever the stored rule holds": one pair for
  // both saved two players as two rounds when the kind was switched.
  const [stageA, stageB] = idsForKind(rule, "stage-winners");
  const [playerA, playerB] = idsForKind(rule, "named");

  return (
    <div className="card elev-sm" style={{ marginTop: 12, gap: 10 }}>
      <span className="card-title" style={{ fontSize: 14 }}>Who plays this match</span>
      <InfoOrFace
        redesign={redesign}
        label="who plays this match"
        face={(words) => (
          <p className="text-muted" style={{ fontSize: 13, margin: "-2px 0 0", lineHeight: 1.55 }}>
            {words}
          </p>
        )}
      >
        One match, and the two players are worked out when the round opens rather than fixed now — so
        correcting a score in an earlier round changes who plays it.
      </InfoOrFace>

      <div className="seg" style={{ width: "100%" }}>
        {(
          [
            ["seeds", "From the standings"],
            ["stage-winners", "Winners of two rounds"],
            ["named", "Two players I pick"],
          ] as Array<[SingleMatchRule["kind"], string]>
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={kind === k ? "on" : ""}
            /* The `on` class is the whole of "this is the rule in force", and
               it is a colour. Which of the three is chosen decides who plays
               this match, so it is not a decoration to announce. */
            aria-pressed={kind === k}
            disabled={pending || locked}
            onClick={() => {
              const why = unavailable(k);
              if (why) {
                // Not selected. Saying why beats a control that looks chosen
                // and stored nothing.
                setError(why);
                return;
              }
              setError("");
              setKind(k);
              if (k === "seeds") save({ kind: k, a: seedA, b: seedB });
              else if (k === "stage-winners") save({ kind: k, a: stageA || others[0].id, b: stageB || others[1].id });
              else save({ kind: k, a: playerA || players[0].id, b: playerB || players[1].id });
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {kind === "seeds" && (
        <div className="pair-grid">
          {([["a", seedA], ["b", seedB]] as Array<["a" | "b", number]>).map(([side, value]) => (
            <div className="field" key={side}>
              <label htmlFor={`${uid}-seed-${side}`}>{side === "a" ? "First player" : "Second player"}</label>
              <select
                id={`${uid}-seed-${side}`}
                className="input"
                value={value}
                disabled={pending || locked}
                onChange={(e) =>
                  save({
                    kind: "seeds",
                    a: side === "a" ? Number(e.target.value) : seedA,
                    b: side === "b" ? Number(e.target.value) : seedB,
                  })
                }
              >
                {Array.from({ length: Math.max(8, players.length) }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "1st in the standings" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      )}

      {kind === "stage-winners" && (
        <div className="pair-grid">
          {([["a", stageA], ["b", stageB]] as Array<["a" | "b", string]>).map(([side, value]) => (
            <div className="field" key={side}>
              <label htmlFor={`${uid}-stage-${side}`}>{side === "a" ? "Winner of" : "Against winner of"}</label>
              <select
                id={`${uid}-stage-${side}`}
                className="input"
                value={value || others[side === "a" ? 0 : 1]?.id || ""}
                disabled={pending || locked}
                onChange={(e) =>
                  save({
                    kind: "stage-winners",
                    a: side === "a" ? e.target.value : stageA || others[0]?.id,
                    b: side === "b" ? e.target.value : stageB || others[1]?.id,
                  })
                }
              >
                {others.map((r) => (
                  <option key={r.id} value={r.id}>{r.label}</option>
                ))}
              </select>
            </div>
          ))}
        </div>
      )}

      {kind === "named" && (
        <div className="pair-grid">
          {([["a", playerA], ["b", playerB]] as Array<["a" | "b", string]>).map(([side, value]) => (
            <div className="field" key={side}>
              <label htmlFor={`${uid}-named-${side}`}>{side === "a" ? "Player" : "Against"}</label>
              <select
                id={`${uid}-named-${side}`}
                className="input"
                value={value}
                disabled={pending || locked}
                onChange={(e) =>
                  save({
                    kind: "named",
                    a: side === "a" ? e.target.value : playerA,
                    b: side === "b" ? e.target.value : playerB,
                  })
                }
              >
                <option value="">Choose…</option>
                {players.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
          ))}
        </div>
      )}

      {/* What the rule currently means, before anybody commits to it. */}
      <div
        style={{
          padding: "9px 11px",
          borderRadius: "var(--radius-md)",
          background: "color-mix(in srgb, var(--color-accent) 7%, transparent)",
          fontSize: 13,
          lineHeight: 1.6,
        }}
      >
        <span className="text-muted">{ruleLabel}</span>
        <br />
        {problem ? (
          <span className="text-muted">
            <Icon name="hourglass" /> {problem}
          </span>
        ) : (
          <strong>
            {aName} v {bName}
          </strong>
        )}
      </div>

      {matchId && drawn && (
        <p className={drawn.state === "begun" ? "text-muted" : "form-error"} style={{ fontSize: 13, lineHeight: 1.55, margin: 0 }}>
          <Icon name="warning-circle" /> {drawn.notice}
        </p>
      )}

      {drawn?.state === "redraw" ? (
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              setError("");
              const res = await createSingleMatch(stageId, true);
              if (!res.ok) setError(res.error ?? "Couldn't draw the match again.");
            })
          }
          style={{ justifyContent: "center" }}
        >
          <Icon name="flag-checkered" /> Draw this match again
        </button>
      ) : matchId && drawn?.state === "unsettled" ? null : matchId ? (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          <Icon name="check-circle" /> The match is made. Enter its result on Score entry.
        </p>
      ) : (
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending || !!problem}
          onClick={() =>
            startTransition(async () => {
              setError("");
              const res = await createSingleMatch(stageId);
              if (!res.ok) setError(res.error ?? "Couldn't create the match.");
            })
          }
          style={{ justifyContent: "center" }}
        >
          <Icon name="flag-checkered" /> Create this match
        </button>
      )}

      {error && (
        <p className="form-error">
          <Icon name="warning-circle" /> {error}
        </p>
      )}
    </div>
  );
}
