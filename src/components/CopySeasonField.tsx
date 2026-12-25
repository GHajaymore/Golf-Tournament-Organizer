"use client";
import { useId, useState } from "react";
import { askBeforeCopy, copyCountsWords, copySeasonQuestion, openingAnswer, type CopySeasonAsk } from "@/lib/domain/season-entry";

/**
 * "COUNTS FOR <SEASON>?" — asked by every door to a copy (Copy last event, Copy on a row, Start from on both forms).
 *
 * Drawn once a first day is picked and only where a season of the club's could take the copy on that day. The original's
 * own answer is already chosen, so nobody who agrees presses anything; under it one line says what the copy will do.
 * Where the original's season cannot take the copy and no other can, there is no question, and the line says why. At a club
 * that never saved its season dates, a day in another year chooses nothing: the line says the years and the person answers.
 * The rule is `domain/season-entry.ts`; `cloneEvent` asks it again.
 */
export function useCopySeason(ask: CopySeasonAsk | undefined, sourceId: string, startOn: string) {
  // Kept with the tournament it was given for: another one picked to copy from is another question.
  const [pressed, setPressed] = useState<{ of: string; answer: string }>();
  const question = copySeasonQuestion(ask, startOn);
  const answer = openingAnswer(question, pressed, sourceId);
  return {
    question,
    answer,
    words: copyCountsWords(ask, question, answer),
    /** What is still to answer before the copy can be made, or "". */
    missing: askBeforeCopy(question, answer),
    /** What `cloneEvent` is handed. */
    countsFor: question.seasons.length > 0 ? (answer ?? "") : "",
    choose: (next: string) => setPressed({ of: sourceId, answer: next }),
  };
}

export function CopySeasonField({ season, disabled = false }: { season: ReturnType<typeof useCopySeason>; disabled?: boolean }) {
  const fid = useId();
  const { question, answer, words, choose } = season;
  if (question.seasons.length === 0 && !words) return null;
  const one = question.seasons.length === 1 ? question.seasons[0] : null;
  const choices = one
    ? [{ id: one.id, label: "Yes" }, { id: "", label: "No" }]
    : [...question.seasons.map((s) => ({ id: s.id, label: s.name })), { id: "", label: "No season" }];
  return (
    <div data-copy-season="" style={{ display: "grid", gap: 4, minWidth: 0, gridColumn: "1 / -1", flexBasis: "100%", overflowWrap: "anywhere" }}>
      {question.seasons.length > 0 && (
        <div role="radiogroup" aria-labelledby={`${fid}-asks`} aria-describedby={`${fid}-does`} style={{ minWidth: 0 }}>
          <div id={`${fid}-asks`} style={{ fontSize: 14, fontWeight: 500 }}>
            {one ? `Counts for ${one.name}?` : "Which season does the copy count for?"}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", columnGap: 20 }}>
            {choices.map((c) => (
              <label key={c.id} style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44, minWidth: 44, fontSize: 14, cursor: "pointer" }}>
                <input type="radio" name={`${fid}-season`} checked={answer === c.id} disabled={disabled} onChange={() => choose(c.id)} />
                <span style={{ minWidth: 0 }}>{c.label}</span>
              </label>
            ))}
          </div>
        </div>
      )}
      <p id={`${fid}-does`} role="status" className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
        {words}
      </p>
    </div>
  );
}
