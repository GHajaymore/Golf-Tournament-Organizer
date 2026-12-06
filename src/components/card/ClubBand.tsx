import type { ReactNode } from "react";

/**
 * The band across the top of a card: the club line in small caps, an italic
 * title (the page's `h1`, or an `h2` for a second card), and one item on the
 * right (a tee, a hole number, a state word). Words are handed in.
 */
export function ClubBand({
  club,
  title,
  level = 1,
  right,
}: {
  club: ReactNode;
  title: ReactNode;
  level?: 1 | 2;
  right?: ReactNode;
}) {
  const Heading = level === 1 ? "h1" : "h2";
  return (
    <div className="c-band">
      <div>
        <p className="c-club">{club}</p>
        <Heading className="c-title">{title}</Heading>
      </div>
      {right ? <div className="c-right">{right}</div> : null}
    </div>
  );
}
