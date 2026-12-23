"use client";
import type { ReactNode } from "react";
import { TEE_POLICY, TEE_POLICY_LABEL, TEE_POLICY_HELP, type TournamentSettings } from "@/lib/tournament-settings";
import { Icon } from "../Icon";
import { Choice, Group } from "../SettingsChoice";

export interface TeeOption {
  id: string;
  name: string;
  /**
   * The course this set belongs to.
   *
   * A tournament played over two venues offers both courses' sets in one list, and clubs name
   * markers alike — the demo club has "Black" on two courses and "Green" on three. Optional so a
   * caller that has not been taught renders exactly what it did.
   */
  courseName?: string;
  courseRating: number;
  slopeRating: number;
  /** False when nobody has entered a rating, so this set changes nothing. */
  rated: boolean;
}

/**
 * THE EVENT'S TEES: the default set, why it may be shut, and who may play others. Lifted out of
 * `PlaySettings` (R3-1), no behaviour change; Event (R3) mounts it beside the course.
 *
 * The chosen set (`teeId`) stays in the caller, because it is saved by the SAME button as the rest
 * of the form: two save models on one screen is how a club changes something, presses Save, and
 * finds half of it kept.
 */
export function EventTees({
  tees,
  teeId,
  blank,
  mark,
  teesDoor,
  playedFromDoor,
  teePolicy,
  canEdit,
  pending,
  onTee,
  onTeePolicy,
}: {
  tees: TeeOption[];
  teeId: string | null;
  /** What no set named means here (`teesBlankWords`): "Not chosen yet", or the one set the card offers. */
  blank: string;
  /** The field's mark, drawn beside its label while publishing waits for it; null when it does not. */
  mark: ReactNode;
  /** Why who may play other tees cannot change now (the rounds rule's sentence, nothing excused), or null. */
  teesDoor: string | null;
  /**
   * Why Played from cannot change now, whatever is chosen (`playedFromDoor`), or null. NOT the same door (N6f, the Golf
   * Product Lead, 22 Dec): a started medal keeps its tees, so the tournament's are open for the rounds still to start while
   * who may play other tees stays shut.
   */
  playedFromDoor: string | null;
  teePolicy: TournamentSettings["teePolicy"];
  canEdit: boolean;
  pending: boolean;
  onTee: (id: string | null) => void;
  onTeePolicy: (v: TournamentSettings["teePolicy"]) => void;
}) {
  // Both shut for one reason (a completed tournament): said once, under both, as it always was.
  const oneDoor = !!playedFromDoor && playedFromDoor === teesDoor;
  return (
    <>
      <Group
        title="Tees"
        /* The last sentence is the one a multi-venue tournament needs: a stored `Player.teeId` names a
           row on ONE course; at another venue it is a slope and a rating from somewhere else, so it is
           stepped past and the player falls in with the rest of the field. */
        blurb="Which set this tournament is played from, and who decides. The tees change the Course Handicap, so they change the strokes. A player's own set only counts at the course it belongs to — anywhere else they play the round's."
      />

      <div className="field">
        <label htmlFor="default-tee">
          Played from <span className="text-muted">· anyone not put on their own set plays these</span>
          {mark}
        </label>
        <select
          id="default-tee"
          className="input"
          // The tees refusal's link lands here (`teesWayOut`): far enough down that the box's own label is seen above it.
          style={{ scrollMarginTop: 80 }}
          value={teeId ?? ""}
          disabled={!canEdit || pending || !!playedFromDoor}
          aria-describedby={playedFromDoor ? (oneDoor ? "default-tee-door" : "played-from-door") : undefined}
          onChange={(e) => onTee(e.target.value || null)}
        >
          {/* NOT AN ANSWER, unless the card offers one set (RD-39): handicaps are worked from the tees played, so the app
              never picks one by its place on the card, and publishing asks for it (`teesOwedFact`). */}
          <option value="">{blank}</option>
          {/* GROUPED BY COURSE when there is more than one, because a two-venue tournament offers both
              and clubs name their markers alike. A single-venue tournament gets a flat list. */}
          {(() => {
            const byCourse = new Map<string, TeeOption[]>();
            for (const t of tees) {
              const key = t.courseName ?? "";
              if (!byCourse.has(key)) byCourse.set(key, []);
              byCourse.get(key)!.push(t);
            }
            const option = (t: TeeOption) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.rated ? ` — ${t.courseRating.toFixed(1)} / ${t.slopeRating}` : " — not rated"}
              </option>
            );
            if (byCourse.size < 2) return tees.map(option);
            return [...byCourse].map(([courseName, rows]) => (
              <optgroup key={courseName} label={courseName || "Other courses"}>
                {rows.map(option)}
              </optgroup>
            ));
          })()}
        </select>
        {/* The rating IS the reason to choose one set over another, so an unrated pick is worth
            saying out loud rather than leaving to be discovered when the strokes come out the same. */}
        {teeId && !tees.find((t) => t.id === teeId)?.rated && (
          <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0", lineHeight: 1.5 }}>
            These tees have no Course Rating or Slope, so every player is scored off their raw
            handicap index. Add the ratings on the course to score properly.
          </p>
        )}
        {/* WHY PLAYED FROM ALONE IS SHUT, under it: what the press would still be refused with whatever is chosen. */}
        {canEdit && playedFromDoor && !oneDoor && (
          <p id="played-from-door" data-testid="played-from-door" className="text-muted" style={{ fontSize: 13, margin: "4px 0 0", lineHeight: 1.5 }}>
            <Icon name="lock-simple" /> {playedFromDoor}
          </p>
        )}
      </div>

      <Choice
        label="Who may play other tees"
        value={teePolicy}
        options={TEE_POLICY}
        labels={TEE_POLICY_LABEL}
        help={TEE_POLICY_HELP}
        disabled={!canEdit || pending || !!teesDoor}
        onChange={onTeePolicy}
      />
      {/* WHY WHO MAY PLAY OTHER TEES IS SHUT, under it, before anybody presses (J12, PR 7b): the rounds
          rule's own sentence, the one Save would be refused with. Said to whoever may edit. A control the
          server would refuse is drawn shut with its reason, never offered and then refused (round-change.ts).
          Played from above stays open after a medal's first card (N6f): the started round keeps its tees. */}
      {canEdit && teesDoor && (
        <p id="default-tee-door" data-testid="default-tee-door" className="text-muted" style={{ fontSize: 13, margin: "4px 0 0", lineHeight: 1.5 }}>
          <Icon name="lock-simple" /> {teesDoor}
        </p>
      )}
    </>
  );
}
