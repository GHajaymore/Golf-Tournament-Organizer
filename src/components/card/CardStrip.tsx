import { CardScroller } from "./CardScroller";
import { ScoreFigure } from "./ScoreFigure";

export interface StripHole {
  /** The course's number for the hole, as the card shows it. */
  hole: number;
  par: number;
  strokes: number | null;
  /** Shots received (positive) or given back (negative) on this hole. */
  shots?: number;
}

/**
 * ONE PLAYER'S CARD AS A STRIP: out, in, and the marks (design C, C3). The holes
 * come in the order the course plays them; the first nine are OUT and the rest
 * IN. Totals add only the holes with a score, and a segment with none shows a
 * dash. Gross AND net are said, as every board says both; the playing handicap
 * and the net are handed in by the caller, who worked them from the exact course
 * handicap, never recomputed here.
 *
 * It scrolls sideways inside its own region (`CardScroller`) and never widens the
 * page. Unwired until the mount PR: see `domain-is-reachable`.
 */
export function CardStrip({
  who,
  holes,
  playing = null,
  net = null,
}: {
  who: string;
  holes: readonly StripHole[];
  /** Playing handicap in whole strokes, for the line beneath. */
  playing?: number | null;
  /** The player's net, handed in (the board's own figure). */
  net?: number | null;
}) {
  const out = holes.slice(0, 9);
  const back = holes.slice(9);
  const sum = (hs: readonly StripHole[], f: (h: StripHole) => number | null) => {
    const vals = hs.map(f).filter((v): v is number => v != null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  };
  const strokesOf = (h: StripHole) => h.strokes;
  const parOf = (h: StripHole) => h.par;
  const cell = (n: number | null) => (n == null ? "–" : String(n));
  const gross = sum(holes, strokesOf);
  const played = holes.filter((h) => h.strokes != null).length;
  const segs: Array<{ key: string; label: string; hs: readonly StripHole[] }> = [{ key: "out", label: "Out", hs: out }];
  if (back.length) segs.push({ key: "in", label: "In", hs: back });

  return (
    <div className="c-strip">
      <CardScroller label={`${who}, scorecard, scrolls sideways`}>
        <table>
          <caption className="c-sr">{who}, hole by hole</caption>
          <thead>
            <tr>
              <th scope="col">Hole</th>
              {segs.flatMap((s) => [
                ...s.hs.map((h) => (
                  <th scope="col" key={`h${h.hole}`}>
                    {h.hole}
                  </th>
                )),
                <th scope="col" key={`t${s.key}`} className="c-sum">
                  {s.label}
                </th>,
              ])}
              {back.length > 0 && (
                <th scope="col" className="c-sum">
                  Tot
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Par</th>
              {segs.flatMap((s) => [
                ...s.hs.map((h) => <td key={`p${h.hole}`}>{h.par}</td>),
                <td key={`pt${s.key}`} className="c-sum">
                  {cell(sum(s.hs, parOf))}
                </td>,
              ])}
              {back.length > 0 && <td className="c-sum">{cell(sum(holes, parOf))}</td>}
            </tr>
            <tr>
              <th scope="row">Score</th>
              {segs.flatMap((s) => [
                ...s.hs.map((h) => (
                  <td key={`s${h.hole}`}>
                    <ScoreFigure who={who} hole={h.hole} par={h.par} strokes={h.strokes} shots={h.shots ?? 0} />
                  </td>
                )),
                <td key={`st${s.key}`} className="c-sum">
                  {cell(sum(s.hs, strokesOf))}
                </td>,
              ])}
              {back.length > 0 && <td className="c-sum">{cell(gross)}</td>}
            </tr>
          </tbody>
        </table>
      </CardScroller>
      <p className="c-strip-line">
        {`Plays ${playing ?? "–"} · gross ${cell(gross)} · net ${net ?? "–"}${played < holes.length ? ` · thru ${played}` : ""}`}
      </p>
    </div>
  );
}
