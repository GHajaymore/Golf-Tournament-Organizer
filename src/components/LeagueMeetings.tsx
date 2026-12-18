import { Fragment, type ReactNode } from "react";
import { absenceWords, DID_NOT_TURN_UP, NOT_PLAYED } from "@/lib/domain/absent-pair";
import { noPairWords } from "@/lib/domain/league-draw";
import { matchIsOver, resolveMatch } from "@/lib/domain/match";
import { nassauPointsWaitingWords } from "@/lib/domain/result-only";
import { forfeitThatCounts, nassauPointsWaiting, nineUnfinished, pairingHolesWon, type LeaguePointsSystem } from "@/lib/domain/league-meeting";
import type { LeagueMeeting, LeaguePairing } from "@/lib/services/league";

/** What the Match column says of a four-ball nobody played out: who was missing, or that it was conceded (H8, F6). */
function settledWithoutPlay(p: LeaguePairing, system: LeaguePointsSystem): string | null {
  if (p.absence) {
    if (p.absence.who === "both") return NOT_PLAYED;
    return p.absence.answer === "loses" ? DID_NOT_TURN_UP : p.absence.answer === "halve" ? "Halved" : "—";
  }
  return forfeitThatCounts(p, system) ? "Conceded" : null;
}

/** The sentence under it. Neither pair coming is already said whole in the column. */
function whySettled(p: LeaguePairing, system: LeaguePointsSystem): string | null {
  if (p.absence) return p.absence.who === "both" ? null : absenceWords(p.absence, { a: p.aName, b: p.bName });
  const loser = forfeitThatCounts(p, system);
  return loser ? `${loser === "A" ? p.aName : p.bName} conceded.` : null;
}

/** "Hollow Pines have no third pair, so Northgate win that match.", once for each club that is short. */
function shortSaid(m: LeagueMeeting): string[] {
  return [...new Set(m.unopposed.map((u) => u.clubId))].map((clubId) => {
    const wins = m.unopposed.filter((u) => u.clubId === clubId);
    return noPairWords(wins[0].shortClubName, wins[0].shortNamed, wins[0].clubName, wins.length);
  });
}

/**
 * ONE WEEK'S MEETINGS: six clubs against six, six four-balls apiece.
 *
 * The screen a captain opens on Thursday night. Each meeting is a heading with
 * the two clubs and the score between them; underneath it, every pairing with
 * who played whom, how the match stands, and what it is worth.
 *
 * THE MATCH LINE COMES FROM `resolveMatch`, which is what the scorecard, the
 * bracket and the money all read. "3&2" on this screen and "3&2" on the card
 * cannot disagree, because there is one function that decides it.
 *
 * A PAIRING STILL OUT ON THE COURSE SAYS SO. Match play pays nothing until a
 * match is decided, so a meeting mid-round shows fewer points than are at
 * stake — and that is the honest reading rather than a provisional total that
 * moves under somebody watching it.
 */
export function LeagueMeetings({
  meetings,
  system,
  desk,
}: {
  meetings: LeagueMeeting[];
  system: LeaguePointsSystem;
  /**
   * What the desk may press on a four-ball, drawn under it, or null where the card is only read (the week's page, which
   * members open). REQUIRED, so a third screen must say which it is.
   */
  desk: ((pairing: LeaguePairing, homeFirst: boolean) => ReactNode) | null;
}) {
  if (meetings.length === 0) {
    return (
      <div className="card elev-sm">
        <span className="card-title">No meetings this round</span>
        <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
          A meeting is two clubs whose nominated pairs are drawn against each
          other. Nominate this week&rsquo;s pairs and draw them, and the
          meetings appear here.
        </p>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {meetings.map((m) => (
        <div key={`${m.clubAId}:${m.clubBId}`} className="card elev-sm">
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <span className="card-title">
              {m.clubAName} v {m.clubBName}
            </span>
            <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>
              {m.pointsA.toFixed(2)} &ndash; {m.pointsB.toFixed(2)}
            </span>
          </div>

          {/* SHORT OF PAIRS, named on the night rather than found on the first
              tee. How many a meeting should have is the league's own setting
              — six is one club's choice, not a rule — so this says nothing at
              all until somebody has declared a number. */}
          {m.unopposed.length > 0
            ? shortSaid(m).map((said) => (
                <div key={said} className="text-muted" style={{ fontSize: 13, marginTop: 4 }}>
                  {said}
                </div>
              ))
            : m.short && (
                <div className="text-muted" style={{ fontSize: 13, marginTop: 4 }}>
                  {m.pairings.length} of {m.expectedPairings} pairs nominated
                </div>
              )}

          <div style={{ overflowX: "auto", marginTop: 10 }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 420 }}>
              <thead>
                <tr>
                  <th style={{ textAlign: "left" }}>{m.clubAName}</th>
                  <th style={{ textAlign: "center", width: 96 }}>Match</th>
                  <th style={{ textAlign: "left" }}>{m.clubBName}</th>
                  <th style={{ textAlign: "right", width: 96 }}>Points</th>
                </tr>
              </thead>
              <tbody>
                {m.pairings.map((p, i) => {
                  const resolved = resolveMatch(p.holes, p.startHole);
                  // The meeting's own figures, so the rows add up to the total above them.
                  const [a, b] = p.points;
                  const nine = system === "nassau" ? nineUnfinished(p) : null;
                  // Given as a Final result, with a nine nobody has said who won: in no table until they do.
                  const waits = nassauPointsWaitingWords(nassauPointsWaiting(p, system));
                  /**
                   * The two sides may be stored either way round — `parentA`
                   * is whichever side the fixture named first, not whichever
                   * club heads this table. Reading the points straight off
                   * would credit the wrong club on half the pairings.
                   */
                  const homeFirst = p.clubA === m.clubAId;
                  const homeName = homeFirst ? p.aName : p.bName;
                  const awayName = homeFirst ? p.bName : p.aName;
                  const homePts = homeFirst ? a : b;
                  const awayPts = homeFirst ? b : a;

                  const settled = settledWithoutPlay(p, system);
                  const why = whySettled(p, system);
                  const press = desk?.(p, homeFirst);

                  return (
                    <Fragment key={i}>
                    <tr>
                      <td>{homeName}</td>
                      <td style={{ textAlign: "center", fontVariantNumeric: "tabular-nums" }}>
                        {/* Unplayed reads as a dash rather than "all square",
                            which is a claim about a match nobody has started.

                            That sentence was here and the cell said AS anyway.
                            A four-ball with no card on either side has no holes
                            at all, `resolveMatch([])` calls that complete — there
                            is nothing left to play — and its result is level. So
                            every four-ball of a week just drawn read "AS"
                            (2026-10-13). `matchIsOver` is the question that
                            knows an empty card is not a finished one.

                            A match still out says how it stands and how far it
                            has got. It said "T", whatever the score. */}
                        {settled ??
                          (matchIsOver(p.holes, p.startHole)
                            ? resolved.resultText
                            : resolved.played > 0
                              ? `${resolved.lead === 0 ? "AS" : `${Math.abs(resolved.lead)} UP`} thru ${resolved.played}`
                              : "—")}
                        {/* A match won before the 18th reads finished, and under a Nassau a point may still be out. */}
                        {nine && (
                          <div className="text-muted" style={{ fontSize: 13 }}>
                            {nine === "both" ? "both nines" : `${nine} nine`} {p.roundClosed ? "halved" : "unfinished"}
                          </div>
                        )}
                        {waits && (
                          <div className="text-muted" style={{ fontSize: 13 }}>
                            {waits}
                          </div>
                        )}
                      </td>
                      <td>{awayName}</td>
                      <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                        {/* A tournament finished before the correction was paid for what it had, so a figure is never hidden. */}
                        {p.finished || a > 0 || b > 0 ? (
                          <>
                            {homePts.toFixed(2)} &ndash; {awayPts.toFixed(2)}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                    {(why || press) && (
                      <tr>
                        <td colSpan={4}>
                          {why && (
                            <div className="text-muted" style={{ fontSize: 13 }}>
                              {why}
                            </div>
                          )}
                          {press}
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  );
                })}
                {/* A pair with nobody put up against it wins (ruling 10(a)). Its points go in with this meeting's first score:
                    until then the other club may still name a pair, and the meeting is drawn again. */}
                {m.unopposed.map((u) => {
                  const home = u.clubId === m.clubAId;
                  return (
                    <tr key={u.teamId}>
                      <td>{home ? u.name : "No pair"}</td>
                      <td style={{ textAlign: "center" }}>Unopposed</td>
                      <td>{home ? "No pair" : u.name}</td>
                      <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                        {m.unopposedCounts ? (
                          <>
                            {(home ? u.points : 0).toFixed(2)} &ndash; {(home ? 0 : u.points).toFixed(2)}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Why a row reads a dash under Points. A Nassau says it in its own words below. */}
          {m.pairings.some((p) => !p.finished && p.absence === null && p.rule !== "whole-card" && !(system === "nassau" && (nineUnfinished(p) || p.resultOnly))) && (
            <div className="text-muted" style={{ fontSize: 13, marginTop: 6 }}>
              A four-ball&rsquo;s points count when it is finished.
            </div>
          )}
          {/* Why the points are fewer than the holes on the card, said where they are read: a four-ball played in
              after it was won. Not for a Nassau, whose holes after the closeout do count, for the back nine. */}
          {(system === "holes" || system === "holes-and-match") &&
            m.pairings.some((p) => pairingHolesWon(p).playedOn > 0) && (
              <div className="text-muted" style={{ fontSize: 13, marginTop: 6 }}>
                Holes played after a match was won are not counted.
              </div>
            )}
          {system === "nassau" && m.pairings.some((p) => nineUnfinished(p)) && (
            <div className="text-muted" style={{ fontSize: 13, marginTop: 6 }}>
              {m.pairings.some((p) => p.roundClosed)
                ? "The round was closed with a nine unfinished, so its point is halved."
                : "A four-ball with a nine unfinished is not in the table yet. Play it out, or the nine is halved when the round is closed."}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
