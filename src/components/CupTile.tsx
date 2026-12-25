"use client";
import { useState } from "react";
import Link from "@/components/RoomLink";
import { setCupSettings } from "@/app/actions/cup";
import { figureOr, readDecimal } from "@/lib/domain/decimal-text";
import { bringIntoView } from "@/lib/bring-into-view";
import { ScopeLockMark } from "@/components/ScopeLockBanner";
import { SCOPE_WORDS, type ScopeLock } from "@/lib/domain/tournament-status";
import { saysChangedElsewhere } from "@/lib/domain/seen-figure";
import { FORM_MAY_NOT_HAVE_SAVED } from "@/lib/domain/typed-box";
import { mayHaveGoneThrough } from "@/lib/press-in-words";
import { SeenLine } from "./SeenLine";
import { useSeenFigures } from "./useStoredFacts";

/**
 * THE CUP'S OWN TILE (R4, the move): points to win and who holds the cup on a tie. It lived on the cup page's
 * lineup; lifted so Rounds & formats can mount the same form (phase 1 section 6, Q5: the cup's settings are
 * rounds-scope settings). `run` is the caller's one way to press an action and say its refusal.
 */
export const CUP_TARGET = "Points to win is a whole or half number, like 14½ — or leave it empty for more than half.";

/**
 * The points to win as typed: 0 is "more than half", null is no figure. "14,5" is fourteen and a half (`decimalPoint`): read as nothing,
 * it set the cup back to "more than half" without a word. An empty box IS "more than half"; anything else that is not a figure is
 * refused beside Save — "abc" did the same as "14,5" until 2026-10-21 (the text-box crawl). Read by this tile and by Rounds & formats.
 */
export function readCupTarget(target: string): number | null {
  const read = readDecimal(target.replace("½", ".5"));
  const points = read.kind === "blank" ? 0 : figureOr(read, Number.NaN);
  return !Number.isFinite(points) || points < 0 || points > 200 || Math.round(points * 2) !== points * 2 ? null : points;
}

type Run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) => void;
interface Team {
  id: string;
  name: string;
}

export function CupTile({
  teams,
  pointsToWin,
  holder,
  locked,
  lockWhy,
  pending,
  run,
}: {
  teams: [Team, Team];
  pointsToWin: number;
  holder: string;
  locked: boolean;
  lockWhy: ScopeLock | null;
  pending: boolean;
  run: Run;
}) {
  /**
   * TWO FACTS, AND ONLY WHAT IS CHANGED HERE TRAVELS (D19-UNTOUCHED-BOX piece D; the Golf Product Lead's ruling of 22 Dec 2026, 5):
   * a box nobody changed shows what the club holds and is not sent, so typing the points never puts back a holder another screen
   * chose; a changed one goes with what it showed when the change began, and after a lost answer with what was sent too (`saw`).
   */
  const seen = useSeenFigures();
  const [edit, setEdit] = useState<{ target?: string; who?: string }>({});
  const target = edit.target ?? (pointsToWin > 0 ? String(pointsToWin) : "");
  const who = edit.who ?? holder;
  /** The figure refused, said beside Save. */
  const [said, setSaid] = useState("");
  /** A press refused over a figure another screen changed: information, beside the box (rule 6). */
  const [seenWords, setSeenWords] = useState<string | null>(null);
  return (
    <form
      className="card elev-sm"
      style={{ display: "flex", flexDirection: "row", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}
      onSubmit={(e) => {
        e.preventDefault();
        const points = seen.isTyped("pointsToWin") ? readCupTarget(target) : undefined;
        if (points === null) {
          setSaid(CUP_TARGET);
          return;
        }
        setSaid("");
        setSeenWords(null);
        const chosen = seen.isTyped("holderGroupId") ? who : undefined;
        // Nothing changed here: nothing to send.
        if (points === undefined && chosen === undefined) return;
        // Only the facts changed here are shown to the club too, so the tile's Saved has nothing kept to say.
        const sent = { ...(points === undefined ? {} : { pointsToWin: points }), ...(chosen === undefined ? {} : { holderGroupId: chosen }) };
        const shown = { ...(points === undefined ? {} : { pointsToWin }), ...(chosen === undefined ? {} : { holderGroupId: holder }) };
        run(async () => {
          const res = await seen.press({ sent, shown }, (saw) => setCupSettings(points, chosen, { saw }));
          // The answer never came: both boxes keep what was typed, and Save sends it again.
          if ("failed" in res) return mayHaveGoneThrough(res.failed) ? { ok: false, error: FORM_MAY_NOT_HAVE_SAVED } : res;
          if (res.ok) {
            // The club's now: the boxes show what it holds, which the same answer brought back.
            setEdit({});
            return res;
          }
          if (!res.changed && !saysChangedElsewhere(res.error)) return res;
          // Typed over a figure another screen changed: that box goes back to what the club holds, the line beside it, and the
          // other keeps what was typed. Said here as information, so `run` has nothing to say.
          const heldPoints = res.changed?.pointsToWin;
          const heldHolder = res.changed?.holderGroupId;
          if (heldPoints !== undefined) {
            seen.forget("pointsToWin");
            setEdit((was) => ({ ...was, target: heldPoints > 0 ? String(heldPoints) : "" }));
          }
          if (heldHolder !== undefined) {
            seen.forget("holderGroupId");
            setEdit((was) => ({ ...was, who: heldHolder }));
          }
          setSeenWords(res.error ?? null);
          return { ok: true };
        });
      }}
    >
      <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
        Points to win
        <input
          id="cup-target"
          className="input"
          inputMode="decimal"
          value={target}
          placeholder="More than half"
          onChange={(e) => {
            seen.typed("pointsToWin", readCupTarget(target) ?? pointsToWin);
            setEdit((was) => ({ ...was, target: e.target.value }));
          }}
          style={{ width: 140 }}
        />
      </label>
      <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
        Holder (keeps it on a tie)
        <select
          id="cup-holder"
          className="input"
          value={who}
          onChange={(e) => {
            seen.typed("holderGroupId", who);
            setEdit((was) => ({ ...was, who: e.target.value }));
          }}
        >
          <option value="">Nobody — a tie is shared</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="btn btn-secondary" disabled={pending || locked} aria-describedby={locked && lockWhy ? "cup-settings-why" : undefined}>
        Save
      </button>
      {locked && <ScopeLockMark />}
      {locked && lockWhy && (
        // THE REASON, WHERE THE PERSON IS (G663-1): Save is greyed and the banner may be off the screen. The machine's
        // own words and way out, beside the control, named by Save's aria-describedby.
        <p id="cup-settings-why" data-lock-why style={{ margin: 0, flexBasis: "100%", fontSize: 14, lineHeight: 1.5 }}>
          <b>{SCOPE_WORDS[lockWhy.scope]}</b> · {lockWhy.because}{" "}
          {lockWhy.correctable ? (
            <span className="text-muted">The Organizer can make a committee correction, above.</span>
          ) : (
            <Link href={lockWhy.wayOut.href} style={{ color: "var(--color-accent-200)", fontWeight: 600 }}>
              {lockWhy.wayOut.says}
            </Link>
          )}
        </p>
      )}
      {said && (
        <p role="alert" className="form-error" style={{ margin: 0, flexBasis: "100%" }} ref={bringIntoView}>
          {said}
        </p>
      )}
      <SeenLine words={seenWords} />
    </form>
  );
}
