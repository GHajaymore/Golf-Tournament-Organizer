import type { ReactNode } from "react";

/**
 * A progress tick. A square is a required stop (filled = done, ringed = Now,
 * empty = to do, warning ring = refused); a circle is an optional one (dashed =
 * unused, ringed = used). The shape comes from the stop's own `state`; this
 * file never counts a stop.
 */
export interface CardTick {
  required: boolean;
  state: "done" | "now" | "todo" | "unused" | "refused";
}

export interface CardTotal {
  key: string;
  /** SET UP, PLAY or FINISH. */
  label: string;
  /** The numbers are handed in, already counted by the one function that counts. */
  figure: number;
  of: number;
  sub?: ReactNode;
  /** The cell that is lit: the group the Now stop is in. */
  now?: boolean;
  ticks?: readonly CardTick[];
  /** The cell's whole name, counts in words, plus the Now stop's label. */
  name: string;
}

const tickClass = (t: CardTick): string => {
  if (t.state === "refused") return "r";
  if (t.required) return t.state === "done" ? "k" : t.state === "now" ? "n" : "";
  return t.state === "done" ? "ou" : t.state === "now" ? "o on" : "o";
};

/**
 * The totals row: OUT | IN | TOT read as SET UP | PLAY | FINISH. Three groups
 * handed in as numbers plus states; it computes nothing. The Now cell is lit
 * and says so in words ("now") and in `aria-current`, never by colour alone.
 */
export function CardTotals({ groups }: { groups: readonly [CardTotal, CardTotal, CardTotal] }) {
  return (
    <div className="c-tot">
      {groups.map((g) => (
        <div
          key={g.key}
          role="group"
          aria-label={g.name}
          aria-current={g.now ? "step" : undefined}
          className={g.now ? "now" : undefined}
        >
          <span className="c-lab" aria-hidden="true">
            {g.label}
            {g.now ? " · now" : ""}
          </span>
          <span className="big" aria-hidden="true">
            {g.figure}
            <small>/{g.of}</small>
          </span>
          {g.sub ? (
            <span className="sub" aria-hidden="true">
              {g.sub}
            </span>
          ) : null}
          {g.ticks && g.ticks.length > 0 ? (
            <span className="c-ticks" aria-hidden="true">
              {g.ticks.map((t, i) => (
                <i key={i} className={tickClass(t)} />
              ))}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}
