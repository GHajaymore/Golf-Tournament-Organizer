import type { CSSProperties } from "react";
import { bringIntoView } from "@/lib/bring-into-view";
import { Icon } from "./Icon";

/**
 * THE LINE BESIDE A FIGURE ANOTHER SCREEN CHANGED (D19-UNTOUCHED-BOX; the Golf Product Lead's ruling of 22 Dec 2026, rule 6):
 * "Changed to $40 on another screen.", or a press refused because the person never saw the figure now held. Plain words in the
 * information style, read out politely (role="status"), never red and never an alert. The words are `domain/seen-figure.ts`'s.
 * `inView`: brought to where the person is looking when it appears, for a press refused at the foot of a form (`RefusalLine`).
 */
export function SeenLine({ words, id, style, inView = false }: { words: string | null; id?: string; style?: CSSProperties; inView?: boolean }) {
  if (!words) return null;
  return (
    <p id={id} role="status" style={{ margin: 0, flexBasis: "100%", fontSize: 13.5, lineHeight: 1.5, ...style }} ref={inView ? bringIntoView : undefined}>
      <Icon name="info" /> {words}
    </p>
  );
}
