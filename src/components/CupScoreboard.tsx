import { cupPoints, cupPointsDecided, cupPointsInPlay, type CupVerdict } from "@/lib/domain/cup";
import type { CupBoard } from "@/lib/services/cup";
import { cardLineText, type CardLine } from "@/lib/domain/card-line";
import { distinctLabels } from "@/lib/format";

/** One sentence under the score: who has the cup, or what each team needs. */
export function cupVerdictLine(board: CupBoard): string {
  const [a, b] = board.teams;
  const name = (side: "A" | "B") => (side === "A" ? a.name : b.name);
  const v: CupVerdict = board.verdict;
  if (board.settled && board.settlement.nothing) return "Not played.";
  if (v.kind === "won") return `${name(v.by)} win the cup.`;
  if (v.kind === "retained") {
    // Level only when every match is in; before that the holder has simply
    // got out of reach, which is how a cup is usually kept.
    const level = cupPointsDecided(board.tally) === cupPointsInPlay(board.tally) && board.tally.a === board.tally.b;
    return level ? `Level — ${name(v.by)} keep the cup.` : `${name(v.by)} keep the cup.`;
  }
  if (v.kind === "tied") return "Level — the cup is shared.";
  if (board.tally.total === 0) {
    // A lineup can exist and be a draft; "no matches" would not be true then.
    return board.sessions.some((s) => !s.published) ? "No lineup has been announced yet." : "No matches in the lineup yet.";
  }
  if (v.needA === null || v.needB === null) return "Points to win: set once every lineup is out.";
  const keeps = board.keeps ? ` · ${cupPoints(board.keeps.at)} keeps it for ${name(board.keeps.by)}` : "";
  return `${cupPoints(board.target)} to win${keeps} · ${a.name} need ${cupPoints(v.needA)}, ${b.name} need ${cupPoints(v.needB)}.`;
}

/**
 * THE CUP SCORE — the one number everybody on the trip is watching — and every
 * session's matches beneath it. Shared by the console, the player board and
 * the public board, so all three say the same thing.
 *
 * Decided matches only in the big figures, never a projection: a match two up
 * with three to play is in the list as "2 UP thru 15", and not yet a point.
 */
export function CupScoreboard({ board }: { board: CupBoard }) {
  const [a, b] = board.teams;
  const { tally } = board;
  return (
    <section className="card elev-sm" aria-labelledby="cup-score" style={{ marginBottom: 16 }}>
      <h2 id="cup-score" className="card-kicker" style={{ margin: 0 }}>
        The cup
      </h2>
      {/* `keep-grid`: phones stack inline grids (globals.css), and a cup score
          stacked into one column is a list, not a scoreboard. */}
      <div
        className="keep-grid"
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)",
          alignItems: "center",
          gap: 12,
          marginTop: 8,
          textAlign: "center",
        }}
      >
        <TeamScore name={a.name} captain={a.captain} points={tally.a} />
        <span className="text-muted" style={{ fontSize: 14 }}>
          v
        </span>
        <TeamScore name={b.name} captain={b.captain} points={tally.b} />
      </div>
      <p style={{ margin: "10px 0 0", textAlign: "center", fontSize: 14 }}>{cupVerdictLine(board)}</p>
      <CupDecidedOn board={board} />
      <p className="text-muted" style={{ margin: "2px 0 0", textAlign: "center", fontSize: 13 }}>
        {tally.decided} of {tally.total} {tally.total === 1 ? "match" : "matches"} decided
        {tally.inPlay > 0 ? ` · ${tally.inPlay} on the course` : ""}
      </p>

      {board.sessions.map((s) => (
        <div key={s.id} style={{ marginTop: 16 }}>
          {/* The format once: a session the club named "Singles, holes 1–9"
              read "SINGLES, HOLES 1–9 · SINGLES" (the cup's UI review). */}
          <h3 style={{ fontSize: 13, letterSpacing: "0.06em", textTransform: "uppercase", margin: "0 0 6px", color: "var(--color-neutral-500)" }}>
            {s.name}
            {s.name.toLowerCase().includes(s.kind.toLowerCase()) ? "" : ` · ${s.kind}`}
          </h3>
          {/* A draft lineup reaches this component only on the staff board;
              everywhere else an unannounced session arrives empty. */}
          {!s.published && !board.settled && s.matches.length > 0 && (
            <p style={{ margin: "0 0 6px", fontSize: 13, color: "var(--color-warning)", fontWeight: 600 }}>
              Draft — only staff can see this lineup until it is announced.
            </p>
          )}
          {s.matches.length === 0 ? (
            <p className="text-muted" style={{ margin: 0, fontSize: 13 }}>
              {board.settled ? "Not played." : s.published ? "Lineup not set yet." : "Lineup not announced yet."}
            </p>
          ) : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
              {/* WHICH COLUMN IS WHICH TEAM, over the matches — the score at
                  the top named them, the rows below did not. */}
              <li
                aria-hidden="true"
                className="keep-grid"
                style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)", gap: 8, fontSize: 13, fontWeight: 600, letterSpacing: "0.04em", color: "var(--color-neutral-400)" }}
              >
                <span>{board.teams[0].name}</span>
                <span />
                <span style={{ textAlign: "right" }}>{board.teams[1].name}</span>
              </li>
              {s.matches.map((m) => (
                <li
                  key={m.id}
                  className="keep-grid"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)",
                    gap: 8,
                    alignItems: "center",
                    fontSize: 13.5,
                    padding: "6px 0",
                    borderTop: "1px solid var(--color-divider)",
                  }}
                >
                  <span style={{ fontWeight: m.state.leader === "A" ? 600 : 400, minWidth: 0 }}>
                    {m.a.join(" & ")}
                    <CardFigures lines={m.cards?.a} holes={m.cards?.holes ?? 18} align="left" />
                  </span>
                  <span
                    style={{
                      fontSize: 13,
                      fontVariantNumeric: "tabular-nums",
                      whiteSpace: "nowrap",
                      textAlign: "center",
                      // A match on the course is the one people are watching:
                      // it reads as clearly as a finished one, never faintest.
                      color: m.state.status === "not-started" || m.state.status === "not-played" ? "var(--color-neutral-500)" : "var(--color-text)",
                      fontWeight: m.state.status === "in-play" ? 600 : 400,
                    }}
                  >
                    {m.state.status === "not-started"
                      ? "—"
                      : m.state.leader
                        ? `${m.state.leader === "A" ? "◀" : ""} ${m.state.label} ${m.state.leader === "B" ? "▶" : ""}`.trim()
                        : m.state.label}
                  </span>
                  <span style={{ textAlign: "right", fontWeight: m.state.leader === "B" ? 600 : 400, minWidth: 0 }}>
                    {m.b.join(" & ")}
                    <CardFigures lines={m.cards?.b} holes={m.cards?.holes ?? 18} align="right" />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}

      {/* POINTS OUTSIDE THE MATCHES — a team net total, say — under the
          sessions, each with who has it or that it is still to be decided. */}
      {board.outside.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <h3 style={{ fontSize: 13, letterSpacing: "0.06em", textTransform: "uppercase", margin: "0 0 6px", color: "var(--color-neutral-500)" }}>
            Other points
          </h3>
          <ul aria-label="Other points" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
            {board.outside.map((o) => (
              <li
                key={o.id}
                style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13.5, padding: "6px 0", borderTop: "1px solid var(--color-divider)" }}
              >
                <span style={{ minWidth: 0 }}>
                  {o.label} <span className="text-muted">· {cupPoints(o.points)} {o.points === 1 ? "point" : "points"}</span>
                </span>
                <span style={{ fontWeight: o.side ? 600 : 400, textAlign: "right" }}>
                  {o.side ? board.teams[o.side === "A" ? 0 : 1].name : <span className="text-muted">{board.settled ? "Not awarded" : "To be decided"}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/**
 * A CUP CUT SHORT SAYS SO, under its result: what was not played, and that the
 * points played decided it (`settleCup`). Nothing while the cup can still be
 * played, nor when every match was. The board's and the player's own card's.
 */
export function CupDecidedOn({ board }: { board: CupBoard }) {
  if (!board.settled || !board.settlement.decidedOn) return null;
  return (
    <p data-cup-decided-on="" style={{ margin: "4px auto 0", textAlign: "center", fontSize: 14, lineHeight: 1.5, maxWidth: "52ch" }}>
      {board.settlement.decidedOn}
    </p>
  );
}

function TeamScore({ name, captain, points }: { name: string; captain: string; points: number }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontFamily: "var(--font-heading)", fontSize: 44, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
        {cupPoints(points)}
      </div>
      <div style={{ fontWeight: 600, marginTop: 4, overflowWrap: "anywhere" }}>{name}</div>
      {captain && (
        <div className="text-muted" style={{ fontSize: 13 }}>
          Captain {captain}
        </div>
      )}
    </div>
  );
}

/**
 * Each ball's gross and net under the names, for a match kept on stroke cards
 * — "always publish gross and net" (Ajay, 2026-10-17). One line a ball; a pair
 * that plays one ball has one. Nothing at all for a tapped match: it has no
 * strokes to show.
 */
function CardFigures({ lines, holes, align }: { lines?: CardLine[]; holes: number; align: "left" | "right" }) {
  if (!lines || lines.length === 0) return null;
  // Named only when the side has two balls, by first name, widened where two clash.
  const short = lines.length > 1 ? distinctLabels(lines.map((l) => l.name)) : [];
  return (
    <span className="text-muted" style={{ display: "block", fontSize: 13, fontWeight: 400, textAlign: align, fontVariantNumeric: "tabular-nums" }}>
      {lines.map((l, i) => (
        <span key={l.name} style={{ display: "block" }}>
          {short[i] ? `${short[i]} ` : ""}
          {cardLineText(l, holes)}
        </span>
      ))}
    </span>
  );
}
