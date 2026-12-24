"use client";
import { useRef, type SyntheticEvent } from "react";
import { readTypedScore, type TypedScore } from "@/lib/domain/score-payload";

/**
 * A FIGURE TYPED REPLACES THE SCORE A BOX HOLDS: the memory that makes it true, in one place (C0, 12 Dec 2026).
 *
 * The score pad had this and the full card's boxes did not, so on the full card a 3 typed over a held 2 was saved as a
 * 23. A browser may put the caret back beside the score the tap selected, so what stands in the box cannot say whether
 * "23" is a 2 and then a 3, or a 3 typed over a 2. What was typed since the box was opened can, and that is kept here.
 *
 * `box` is whose and which hole's score this is, where one box shows one hole after another; `shown` is what it shows.
 */
export function useTypedScore(box: string, shown: string) {
  /** The figure typed since the box was opened, and into which box. While the box still shows it, the next figure follows it. */
  const typed = useRef("");
  const asTyped = (figure: string) => `${box}: ${figure}`;
  return {
    /** Tapped, or tabbed to: whatever it shows is a score held, and is selected to say so. */
    open(e: SyntheticEvent<HTMLInputElement>) {
      typed.current = "";
      e.currentTarget.select();
    },
    /**
     * For `onInput`: what was typed where the box still shows what it showed, which React calls no change and never hands to
     * `onChange`. It is the same figure typed again, or a figure the card was redrawn over before React heard of it (a 5 at
     * the 16th was lost so, 24 Dec 2026). Null where `onChange` has it, for a deletion, and where nothing new was said.
     */
    unheard(e: SyntheticEvent<HTMLInputElement>): TypedScore | null {
      const how = e.nativeEvent as InputEvent | undefined;
      if (e.currentTarget.value !== shown || how?.inputType?.startsWith("delete")) return null;
      // A browser may give no `data`. Then nothing says what was typed, and it is not guessed: the figure shown stands.
      const data = how?.data || shown;
      if (data === shown && !/^\d+$/.test(shown)) return null;
      const hear = (text: string, follows: boolean) => readTypedScore({ text, shown, follows, how });
      const follows = typed.current === asTyped(shown);
      let said = data === shown ? hear(shown, true) : hear(follows ? shown + data : data, follows);
      // A keyboard that composes sends the whole word again: a "12" after the 1 is a 12. Only that: a 1 too many after an 11 is no 1.
      if (follows && data.length > shown.length && data.startsWith(shown)) said = hear(data, true);
      if (said.kind === "score") typed.current = asTyped(String(said.strokes));
      return said;
    },
    /** For `onChange`: what the person has just said. */
    read(e: { target: { value: string }; nativeEvent: unknown }): TypedScore {
      const said = readTypedScore({
        text: e.target.value,
        shown,
        follows: typed.current === asTyped(shown),
        how: e.nativeEvent as InputEvent | undefined,
      });
      if (said.kind === "score") typed.current = asTyped(String(said.strokes));
      if (said.kind === "cleared") typed.current = asTyped("");
      return said;
    },
    /** The score is finished: the next figure typed here replaces it. */
    done() {
      typed.current = "";
    },
  };
}
