import { scoreWord } from "@/lib/domain/score-payload";
import { markFor } from "./marks";
import { StrokeDots } from "./StrokeDots";

/**
 * One hole's score as the card draws it: the figure, its mark and its stroke
 * dots, with an accessible name that says all of it ("Zz Player, hole 7, par 4:
 * 3, birdie, receives 1 shot, net 2"). The mark and the word both come from
 * `scoreKind` (`score-payload.ts`), so a screen reader hears what the eye sees.
 *
 * Inside a lit cell the mark draws in `currentColor` (see card.css): the ring
 * and the lit cell can be one colour on a dark ground.
 */
export function ScoreFigure({
  strokes,
  par,
  hole,
  who = "",
  shots = 0,
  net = null,
}: {
  strokes: number | null;
  par: number | null | undefined;
  /** The course's number for the hole, as the card shows it. */
  hole: number;
  who?: string;
  shots?: number;
  net?: number | null;
}) {
  const label = `${who ? `${who}, hole` : "Hole"} ${hole}${par ? `, par ${par}` : ""}`;
  const shotWords =
    shots > 0
      ? `receives ${shots} shot${shots === 1 ? "" : "s"}`
      : shots < 0
        ? `gives back ${-shots} shot${shots === -1 ? "" : "s"}`
        : "";
  const word = scoreWord(strokes, par);
  const said =
    strokes != null
      ? `${label}: ${[String(strokes), word.toLowerCase(), shotWords, net != null ? `net ${net}` : ""].filter(Boolean).join(", ")}`
      : label;
  const mark = markFor(strokes, par);
  return (
    <span className="c-fig-box" role="img" aria-label={said}>
      <span className={`c-n${mark ? ` ${mark}` : ""}`}>{strokes ?? "–"}</span>
      <StrokeDots shots={shots} />
    </span>
  );
}
