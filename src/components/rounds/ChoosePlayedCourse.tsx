"use client";
import { useId, useState } from "react";
import { chooseCoursePlayed } from "@/app/actions/courses";
import { Icon } from "@/components/Icon";
import { inWords, useAction } from "@/components/useAction";
import { playedAtWords, playedCourseAnchor, type CourseQuestion } from "@/lib/domain/course-put-right";
import type { CourseToChoose } from "@/lib/services/round-course-put-right";

/**
 * A ROUND SCORED WITH NO COURSE, PUT RIGHT WHERE ITS COURSE IS CHOSEN (the golf ruling of 19 Dec 2026).
 *
 * Above the rounds, on either look of Rounds & formats, because nobody is sent a message: whoever opens the screen sees it. The
 * course and its tees are ONE choice, since the strokes need both. What it changes is asked before anything is written, with the
 * list of every player's strokes, and pressing Yes writes exactly that or asks again (`chooseTheCourseItWasPlayedOn`).
 *
 * Always mounted for staff, with no rounds it draws nothing: what was done is said here after its round has left the list.
 */
export function ChoosePlayedCourse({ rounds }: { rounds: readonly CourseToChoose[] }) {
  const [done, setDone] = useState("");
  if (rounds.length === 0 && !done) return null;
  return (
    <>
      {done && (
        <p role="status" className="card elev-sm" style={{ margin: "0 0 12px", fontSize: 15, lineHeight: 1.5, overflowWrap: "anywhere" }}>
          {done}
        </p>
      )}
      {rounds.map((r) => (
        <OneRound key={r.stageId} of={r} onDone={setDone} />
      ))}
    </>
  );
}

/** One choice: a course and the set it was played from. A course with no rated set is still offered, and answered in words. */
const choicesOf = (courses: CourseToChoose["courses"]) =>
  courses.flatMap((c): { key: string; courseId: string; teeId: string | null; says: string }[] =>
    c.tees.length > 0
      ? c.tees.map((t) => ({ key: `${c.id} ${t.id}`, courseId: c.id, teeId: t.id, says: playedAtWords(c.name, t.name) }))
      : [{ key: c.id, courseId: c.id, teeId: null, says: `${c.name} (no tee ratings yet)` }],
  );

function OneRound({ of, onDone }: { of: CourseToChoose; onDone: (said: string) => void }) {
  const id = useId();
  const { pending, error, setError, startTransition } = useAction();
  const choices = choicesOf(of.courses);
  const [key, setKey] = useState("");
  const [asked, setAsked] = useState<{ question: CourseQuestion; seen: string } | null>(null);
  const chosen = choices.find((c) => c.key === key) ?? null;

  const press = (seen: string | null) => {
    if (!chosen) return;
    startTransition(async () => {
      setError("");
      const res = await inWords(() => chooseCoursePlayed(of.stageId, chosen.courseId, chosen.teeId, seen));
      if (res.ok) {
        setAsked(null);
        onDone(res.said);
      } else if ("needsConfirm" in res && res.needsConfirm) setAsked({ question: res.question, seen: res.seen });
      else {
        setAsked(null);
        setError(("error" in res && res.error) || "Couldn't save that.");
      }
    });
  };

  return (
    <section
      id={playedCourseAnchor(of.stageId)}
      aria-label={`The course ${of.round} was played on`}
      className="card elev-sm"
      style={{ gap: 10, marginBottom: 12, minWidth: 0, borderColor: "var(--color-accent-700)", scrollMarginTop: 80 }}
    >
      <span className="card-kicker">{of.round}</span>
      <p style={{ margin: 0, fontSize: 16, fontWeight: 600, lineHeight: 1.45, overflowWrap: "anywhere" }}>{of.said}</p>
      {of.blocked ? (
        <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, overflowWrap: "anywhere" }}>{of.blocked}</p>
      ) : asked ? (
        <div role="group" aria-labelledby={`${id}-ask`} style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
          <p id={`${id}-ask`} style={{ margin: 0, fontSize: 16, fontWeight: 600, overflowWrap: "anywhere" }}>
            {asked.question.title}
          </p>
          {asked.question.strokes && (
            <details>
              <summary style={{ fontSize: 15, lineHeight: 1.5, minHeight: 44, display: "list-item", paddingTop: 10, cursor: "pointer", overflowWrap: "anywhere" }}>{asked.question.strokes.title}</summary>
              <ul style={{ margin: "4px 0 0", paddingLeft: 20, fontSize: 15, lineHeight: 1.6 }}>
                {asked.question.strokes.list.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </details>
          )}
          {asked.question.lines.map((line) => (
            <p key={line} style={{ margin: 0, fontSize: 15, lineHeight: 1.5, overflowWrap: "anywhere" }}>
              {line}
            </p>
          ))}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary btn-block" style={{ minHeight: 48 }} disabled={pending} onClick={() => press(asked.seen)}>
              {pending ? "Saving…" : asked.question.yes}
            </button>
            <button type="button" className="btn btn-secondary" style={{ minHeight: 48 }} disabled={pending} onClick={() => setAsked(null)}>
              Not now
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
          <label htmlFor={`${id}-course`} style={{ fontSize: 14, fontWeight: 600 }}>
            Course and tees {of.round} was played from
          </label>
          <select id={`${id}-course`} className="input" style={{ minHeight: 48, fontSize: 16, width: "100%", minWidth: 0 }} value={key} disabled={pending} onChange={(e) => setKey(e.target.value)}>
            <option value="">Choose the course and tees</option>
            {choices.map((c) => (
              <option key={c.key} value={c.key}>
                {c.says}
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-primary" style={{ minHeight: 48, alignSelf: "flex-start" }} disabled={pending || !chosen} onClick={() => press(null)}>
            {pending ? "Working it out…" : "See what changes"}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="form-error" style={{ margin: 0, overflowWrap: "anywhere" }}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
    </section>
  );
}
