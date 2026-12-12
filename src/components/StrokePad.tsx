"use client";
import { useEffect, useId, useRef, type SyntheticEvent } from "react";
import { parseStroke, scoreMark, scoreWord, typedInto } from "@/lib/domain/score-payload";

/**
 * ONE PRESS, ONE SCORE (C2a, 11 Dec 2026): seven figures round par, named the
 * way a golfer names them, and Other for anything else. Eight cells, four
 * across, so par is the third key in the top row on every hole and an 8 on a
 * par 4 is a press rather than a typed number. Keys are 56px high, for a glove.
 *
 * It knows one player and one hole and nothing about whose turn is next: the
 * card that draws it says which (`label`, `boxLabel`) and decides what a press
 * does. Imported STATICALLY: with no signal a chunk never fetched cannot be.
 *
 * Drawn by `.sc-pad` in design-system.css, theme tokens only; the contrast of
 * every part is worked out in `score-pad.test.tsx`.
 */
export function StrokePad({
  label,
  boxLabel,
  par,
  strokes,
  onPick,
  onDone,
  onType,
  live,
  holding,
}: {
  /** What the pad scores, for a screen reader: "Score for hole 7". */
  label: string;
  /** The typed box's name: "Strokes on hole 7". Some twenty specs find it by this. */
  boxLabel: string;
  /** Undefined without a course card: the keys then count from 4 and claim no golf word. */
  par: number | undefined;
  strokes: number | null;
  /** `moveOn` false while a score is still being TYPED: "10" arrives as "1", then "0". */
  onPick: (v: number | null, moveOn?: boolean) => void;
  /** The typed score is finished (Enter): move on as a press would. */
  onDone: () => void;
  /** Other was opened to type in: the card must not move on under it. */
  onType: () => void;
  /** False until the page's script is running: a tap before then is lost, so nothing can be tapped. */
  live: boolean;
  /** B117: the card has just moved on and drops taps for a moment. `aria-disabled`, never `disabled`: the click still runs, and is answered with a note. */
  holding: boolean;
}) {
  // One id per pad (2026-11-05): a match keeper's page holds two.
  const boxId = `hbh-other-${useId()}`;
  const box = useRef<HTMLInputElement>(null);
  // Enter moves the card on and leaves the caret here, now over the next player's or hole's score: selected too.
  useEffect(() => {
    if (box.current && box.current === document.activeElement) box.current.select();
  }, [boxLabel]);
  /** The figure typed since the box was opened, and for which hole. While the box still shows it, the next figure follows it ("1", "0"); anything else in the box is a score held, and is replaced. */
  const typed = useRef("");
  const asTyped = (figure: string | number) => `${boxLabel}: ${figure}`;
  const open = (e: SyntheticEvent<HTMLInputElement>) => {
    typed.current = "";
    e.currentTarget.select();
    onType();
  };
  return (
    <div role="group" aria-label={label} className="sc-pad">
      {[-2, -1, 0, 1, 2, 3, 4].map((rel) => {
        const n = (par ?? 4) + rel;
        return n < 1 ? null : (
          // A press SETS the score, never clears it (2026-10-09): a double-tap on "4 Par" used to
          // set the 4, clear it and move on past a blank hole. Emptying the box is how one is cleared.
          <button key={rel} type="button" onClick={() => onPick(n)} disabled={!live} aria-disabled={holding ? "true" : undefined} aria-pressed={strokes === n}>
            <b>{n}</b>
            {/* The key keeps its short word; the rule says "Double bogey". */}
            <small>{scoreWord(n, par).replace(" bogey", "")}</small>
          </button>
        );
      })}
      <label htmlFor={boxId}>
        {/* The hole's score with its mark, ring or box, drawn behind the figure in the box. */}
        <span aria-hidden="true" className={`sc-score${scoreMark(strokes, par)}`} />
        <small>{strokes == null ? "Other" : "Score"}</small>
        <input
          ref={box}
          id={boxId}
          inputMode="numeric"
          autoComplete="off"
          value={strokes ?? ""}
          // A figure typed REPLACES the one held: "9" after a 5 read as 59, which is no score, and blanked the hole.
          // The selection only SHOWS that: a browser may put the caret back, so `typedInto` is what decides.
          onFocus={open}
          onClick={open}
          // The figure already held, typed again, is no change to React: noted here, so "1" then "0" over a 1 is a 10.
          onInput={(e) => {
            if (e.currentTarget.value === String(strokes ?? "")) typed.current = asTyped(e.currentTarget.value);
          }}
          onChange={(e) => {
            const held = String(strokes ?? "");
            const figure = typed.current === asTyped(held) ? e.target.value : typedInto(e.target.value, held, e.nativeEvent as InputEvent);
            const v = parseStroke(figure);
            // No score is no reason to lose the one held: the box goes back to it. Only emptying it clears.
            if (v === null && figure !== "") return;
            typed.current = asTyped(v ?? "");
            onPick(v, false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && strokes != null) onDone();
          }}
          disabled={!live}
          aria-label={boxLabel}
        />
      </label>
    </div>
  );
}
