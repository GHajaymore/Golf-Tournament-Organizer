"use client";
import type { CSSProperties } from "react";
import { bringIntoView } from "@/lib/bring-into-view";
import { saysChangedElsewhere } from "@/lib/domain/seen-figure";
import { Icon } from "./Icon";
import { SeenLine } from "./SeenLine";

/**
 * A PRESS REFUSED, SAID BESIDE THE PRESS: announced (`role="alert"`), and brought into view when it appears. Draws nothing with no words.
 *
 * Put it WITH the buttons it answers for: in the foot that stays put, under the row of buttons, in the row of the list. A line at the top
 * of the screen, or after a long body, is drawn and never read (19 Dec 2026: the Publish box on a phone, a season's rules, Members). A
 * screen with several places to press asks `useAction().refusedAt(place)` which of them was refused.
 *
 * A FIGURE CHANGED ON ANOTHER SCREEN IS NOT A MISTAKE OF THEIRS: said in the same place, in the information style, read out politely and
 * never an alert (`SeenLine`; the Golf Product Lead's ruling of 22 Dec 2026, rule 6).
 */
export function RefusalLine({ words, style }: { words: string; style?: CSSProperties }) {
  if (!words) return null;
  if (saysChangedElsewhere(words)) return <SeenLine words={words} style={{ overflowWrap: "anywhere", ...style }} inView />;
  return (
    <p role="alert" className="form-error" style={{ margin: 0, overflowWrap: "anywhere", ...style }} ref={bringIntoView}>
      <Icon name="warning-circle" /> {words}
    </p>
  );
}

/**
 * The same, for a refusal in the row of a table wider than the screen: the words stay in the part of the table that is showing, so a
 * press at the far right of the row is answered there, not at the row's start off the left of a phone.
 */
export const IN_A_WIDE_ROW: CSSProperties = { position: "sticky", left: 12, width: "fit-content", maxWidth: "min(420px, calc(100vw - 84px))", whiteSpace: "normal" };
