"use client";
import { useId, useState, useTransition } from "react";
import { setStandingTees } from "@/app/actions/standard-tees";
import { standardTeesFor, standingChoices, womensLine } from "@/lib/domain/standard-tees";
import { saysChangedElsewhere } from "@/lib/domain/seen-figure";
import type { StandingCourse } from "@/lib/services/standing-tees";
import { SeenLine } from "@/components/SeenLine";
import { useForgetWhenRedrawn, useSeenFigures } from "@/components/useStoredFacts";

/**
 * ONE COURSE'S STANDING TEES: the men's (or open) set to choose, and the women's set the card gives, shown.
 *
 * Nothing is chosen for the club: "Not chosen yet" is what it reads until somebody says. Only the sets the rule would
 * take are listed; the server asks the same rule again, and a refusal is said under the box that was pressed.
 */
export function StandingTeesForm({ course, canEdit }: { course: StandingCourse; canEdit: boolean }) {
  const fid = useId();
  const [pending, startTransition] = useTransition();
  const [refusal, setRefusal] = useState("");
  const [kept, setKept] = useState(false);
  const standing = standardTeesFor(course);
  const choices = standingChoices(course);
  const chosen = standing.state === "set" ? standing.tee : null;
  // A set that stopped being usable says why. "Nobody has said yet" is what the box itself reads.
  const why = standing.state === "ask" && standing.why !== "not-said" ? standing.said : "";
  /** What the box shows of the club's: a set, or "Not chosen yet", which a stored set that cannot be used also reads. */
  const shows = chosen?.id ?? null;
  const seen = useSeenFigures();
  useForgetWhenRedrawn(seen, { teeId: shows });

  const choose = (teeId: string) => {
    setRefusal("");
    setKept(false);
    startTransition(async () => {
      const res = await seen.press({ sent: { teeId: teeId || null }, shown: { teeId: shows } }, (saw) => setStandingTees(course.id, teeId || null, { saw }));
      if (res.ok) setKept(true);
      else setRefusal(res.error ?? "That could not be saved.");
    });
  };

  return (
    <div className="field" data-standing-tees={course.id} style={{ minWidth: 0 }}>
      <label htmlFor={`${fid}-tees`} style={{ overflowWrap: "anywhere" }}>
        {course.name} <span className="text-muted">· men&rsquo;s tees</span>
      </label>
      {choices.length === 0 ? (
        <p className="text-muted" style={{ fontSize: 14, margin: "4px 0 0" }}>
          No tees to choose yet. Add the set your men play from to this course, with its course rating and slope.
        </p>
      ) : canEdit ? (
        <select
          id={`${fid}-tees`}
          className="input"
          value={shows ?? ""}
          disabled={pending}
          aria-describedby={`${fid}-women`}
          onChange={(e) => choose(e.target.value)}
          style={{ minHeight: 44, maxWidth: 360 }}
        >
          <option value="">Not chosen yet</option>
          {choices.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} · {t.courseRating.toFixed(1)} / {t.slopeRating}
            </option>
          ))}
        </select>
      ) : (
        <p style={{ margin: "4px 0 0" }}>{chosen ? chosen.name : "Not chosen yet"}</p>
      )}
      {why && (
        <p style={{ fontSize: 14, margin: "4px 0 0" }} data-standing-why>
          {why}
        </p>
      )}
      {choices.length > 0 && (
        <p id={`${fid}-women`} className="text-muted" style={{ fontSize: 14, margin: "4px 0 0" }}>
          {womensLine(course)}.
        </p>
      )}
      {/* A set chosen on another screen is information, never an alert. */}
      {saysChangedElsewhere(refusal) ? (
        <SeenLine words={refusal} />
      ) : refusal ? (
        <p className="form-error" role="alert" style={{ margin: "4px 0 0" }}>
          {refusal}
        </p>
      ) : null}
      {kept && !pending && !refusal && (
        <p role="status" className="text-muted" style={{ fontSize: 14, margin: "4px 0 0" }}>
          Saved. New events here start from {chosen ? `the ${chosen.name} tees` : "no set: the create asks"}.
        </p>
      )}
    </div>
  );
}
