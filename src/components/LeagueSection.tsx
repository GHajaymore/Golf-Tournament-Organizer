import { prisma } from "@/lib/db";
import { flightsIn, nominationsFor } from "@/lib/services/league-nomination";
import { leagueMeetings, leaguePairsWaiting, leaguePlayoffs, leagueRestingClub, leagueTable, type LeaguePairing } from "@/lib/services/league";
import { AbsentPair } from "@/components/AbsentPair";
import { absentPairNow } from "@/lib/domain/absent-pair";
import { sitsOutWords } from "@/lib/domain/league-draw";
import { resolveMatch } from "@/lib/domain/match";
import {
  isLeaguePointsSystem,
  LEAGUE_POINTS_LABEL,
  type LeaguePointsSystem,
} from "@/lib/domain/league-meeting";
import { PairBuilder } from "@/components/PairBuilder";
import { LeagueMeetings } from "@/components/LeagueMeetings";
import { LeagueTable } from "@/components/LeagueTable";
import { LeagueSettings } from "@/components/LeagueSettings";
import { LeagueDraw } from "@/components/LeagueDraw";
import { LeaguePlayoffs } from "@/components/LeaguePlayoffs";
import { PlayoffDecision, type DecidableMeeting } from "@/components/PlayoffDecision";
import { leagueMeetings as meetingsOfRound } from "@/lib/services/league";
import { keepingPreview } from "@/lib/services/screens-shown";
import { leaguePlayoffsHeld } from "@/lib/held-doors";
import type { ScopeLock } from "@/lib/domain/tournament-status";

/**
 * AN INTERCLUB LEAGUE, ON THE SCREEN THAT ALREADY OWNS SIDES.
 *
 * Three things a captain and an organizer want on a Thursday, in the order
 * they want them: this week's team sheets, this week's meetings, and where the
 * clubs stand after six weeks.
 *
 * THE CLUB IS A FLIGHT. `Group` already is what a league club is: named,
 * belonging to the tournament rather than a round, its roster is
 * `Player.groupId`, and it carries the optional captain the organizer appoints
 * in flights setup. A league is a tournament whose flights are clubs.
 */
export async function LeagueSection({
  eventId,
  stageId,
  canEdit,
  drawMoved,
  lock,
}: {
  eventId: string;
  stageId: string;
  /**
   * The sides' lock READ COMPLETION-ONLY, the one value the page read for its banner (B115b). REQUIRED, so a second caller
   * must ask. Null while the tournament is live (a live league nominates, withdraws and draws all season); once completed
   * the settings, the team sheets, the play-off decision and the draw are all shut and marked.
   */
  lock: ScopeLock | null;
  /** Whether the viewer may change the league's rules — the organizer only. */
  canEdit: boolean;
  /**
   * "Draw this week" is drawn on Tee times & draw instead (`leagueDrawPlace` === "teeTimes", B110). REQUIRED, so a
   * second caller must ask; the control is mounted on exactly one of the two screens.
   */
  drawMoved: boolean;
}) {
  const clubs = await flightsIn(eventId);
  if (clubs.length === 0) return null;

  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: {
      leaguePoints: true,
      leagueMatchBonus: true,
      leaguePairs: true,
      leaguePlayoffClubs: true,
      leagueAbsentPair: true,
    },
  });

  const matchBonus = event?.leagueMatchBonus ?? 2;
  const pairs = event?.leaguePairs ?? 0;
  const absentPair = absentPairNow(event?.leagueAbsentPair ?? "");
  const playoffsHeld = await leaguePlayoffsHeld();

  /**
   * A LEAGUE IS SWITCHED ON, NOT INFERRED. Flights and a four-ball round are
   * what a league is made of, and also what an ordinary flighted four-ball is
   * made of — so the section used to appear on both, calling a club's flights
   * "clubs" and its draw "meetings". Choosing a scoring system is the switch.
   *
   * Until then the organizer gets the switch and nobody else gets anything.
   */
  if (!isLeaguePointsSystem(event?.leaguePoints)) {
    if (!canEdit) return null;
    return (
      <section style={{ marginTop: 28 }}>
        <div className="page-kicker">League</div>
        <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
          Running a club league — flights as clubs, pairs nominated each week,
          meetings and a table? Choose a scoring system to switch it on.
        </p>
        {/* THE SAME PANEL BEFORE AND AFTER THE LEAGUE IS ON — hence the key, here
            and on the one below. They are drawn at two places in this file, and
            the save that switches a league on moves the screen from this branch
            to that one: without the key React threw this panel away and made a
            new one, shut, and the word "Saved." went with the old one. */}
        <LeagueSettings
          key="league-settings"
          points=""
          matchBonus={matchBonus}
          pairs={pairs}
          playoffs={event?.leaguePlayoffClubs ?? 0}
          playoffsHeld={playoffsHeld}
          absentPair={absentPair}
          canEdit={canEdit}
          locked={lock !== null}
        />
      </section>
    );
  }
  const system: LeaguePointsSystem = event.leaguePoints;

  const [meetings, table, nominations, drawn, playoffs, resting, waiting] = await Promise.all([
    leagueMeetings(eventId, stageId, system, matchBonus),
    leagueTable(eventId, system, matchBonus),
    Promise.all(clubs.map((c) => nominationsFor(eventId, stageId, c.id))),
    prisma.match.count({ where: { eventId, stageId } }),
    leaguePlayoffs(eventId, system, matchBonus),
    leagueRestingClub(eventId, stageId),
    leaguePairsWaiting(eventId, stageId),
  ]);

  /**
   * The desk's own control, under a four-ball nobody has put a hole on, or one somebody is recorded as missing from. A
   * four-ball under way was started by both pairs, and the server refuses it too.
   */
  const desk = (p: LeaguePairing, homeFirst: boolean) => {
    if (p.absence === null && (p.finished || resolveMatch(p.holes, p.startHole).played > 0)) return null;
    const a = { id: p.aId, name: p.aName };
    const b = { id: p.bId, name: p.bName };
    return <AbsentPair matchId={p.matchId} pairs={homeFirst ? [a, b] : [b, a]} recorded={p.absence !== null} locked={lock !== null} />;
  };

  /**
   * THE PLAY-OFF MEETINGS SOMEBODY HAS TO DECIDE, or has decided.
   *
   * A level meeting waits on a play-off hole; a meeting somebody won can still
   * be overturned by the committee, with a reason. Read from the bracket the
   * screen is already showing, so the control and the display cannot disagree
   * about which meetings exist.
   */
  const decidable: DecidableMeeting[] = [];
  if (playoffs && canEdit) {
    const nameOf = (id: string) => playoffs.names[id] ?? "—";
    for (const round of playoffs.rounds) {
      const played = await meetingsOfRound(eventId, round.stageId, system, matchBonus);
      for (const m of round.meetings) {
        if (!m) continue;
        const outcome = played.find(
          (p) =>
            (p.clubAId === m.clubA && p.clubBId === m.clubB) ||
            (p.clubAId === m.clubB && p.clubBId === m.clubA),
        );
        if (!outcome?.complete) continue;
        const decision = round.decisions.find(
          (d) =>
            (d.clubA === m.clubA && d.clubB === m.clubB) ||
            (d.clubA === m.clubB && d.clubB === m.clubA),
        );
        decidable.push({
          stageId: round.stageId,
          roundName: round.name,
          clubA: m.clubA,
          clubB: m.clubB,
          clubAName: nameOf(m.clubA),
          clubBName: nameOf(m.clubB),
          level: outcome.pointsA === outcome.pointsB,
          decided: decision
            ? {
                winner: decision.winner,
                overrode: decision.overrode,
                note: decision.note,
                decidedBy: decision.decidedBy,
              }
            : null,
        });
      }
    }
  }

  return (
    <section style={{ marginTop: 28 }}>
      <div className="page-kicker">League</div>
      <h2 className="page-title" style={{ fontSize: 20, margin: "4px 0 0" }}>
        Clubs, pairs and meetings
      </h2>
      <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
        {LEAGUE_POINTS_LABEL[system]}
      </p>
      <LeagueSettings
        key="league-settings"
        points={system}
        matchBonus={matchBonus}
        pairs={pairs}
        playoffs={event?.leaguePlayoffClubs ?? 0}
        playoffsHeld={playoffsHeld}
        absentPair={absentPair}
        canEdit={canEdit}
        locked={lock !== null}
      />

      <h3 style={{ fontSize: 15, margin: "20px 0 10px" }}>
        This week&rsquo;s team sheets
      </h3>
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        {nominations
          .filter((n): n is NonNullable<typeof n> => n !== null)
          .map((club) => (
            <PairBuilder key={club.clubId} club={club} stageId={stageId} waiting={waiting} locked={lock !== null} />
          ))}
      </div>
      {/* The bracket says who meets in a play-off, so a pair named once it is drawn waits for the press. */}
      {drawn > 0 && playoffs?.rounds.some((r) => r.stageId === stageId) && (
        <p className="text-muted" style={{ margin: "12px 0 0", fontSize: 13 }}>
          This is a play-off week. A pair named now gets its match when you press Redraw this week.
        </p>
      )}
      {drawMoved ? (
        <p data-league-draw-moved="" className="text-muted" style={{ margin: "16px 0 0", fontSize: 13 }}>
          Draw this week is in the draw section of{" "}
          <a href={await keepingPreview(`/foursomes?round=${stageId}`)} style={{ display: "inline-block", minHeight: 48 }}>
            Tee times &amp; draw
          </a>
          .
        </p>
      ) : (
        <LeagueDraw stageId={stageId} drawn={drawn} locked={lock !== null} />
      )}

      <h3 style={{ fontSize: 15, margin: "28px 0 10px" }}>
        This week&rsquo;s meetings
      </h3>
      {resting && (
        <p className="text-muted" style={{ margin: "0 0 10px", fontSize: 13 }}>
          {sitsOutWords(resting)}.
        </p>
      )}
      <LeagueMeetings meetings={meetings} system={system} desk={desk} />

      <h3 style={{ fontSize: 15, margin: "28px 0 10px" }}>
        {playoffs ? "Season table" : "League table"}
      </h3>
      <LeagueTable rows={table.rows} pointsLabel="Points" orderNote={table.orderNote} corrected={table.corrected} walkover={table.walkover} />

      {playoffs && (
        <>
          <h3 style={{ fontSize: 15, margin: "28px 0 10px" }}>Play-offs</h3>
          <LeaguePlayoffs playoffs={playoffs} />
          {/* WHAT THE COURSE DECIDED AND THE APP CANNOT SEE: the play-off
              hole on a level meeting, and the committee setting a played
              result aside. Staff only — the bracket above shows the answer
              to everybody, this records it. */}
          {canEdit && <PlayoffDecision meetings={decidable} locked={lock !== null} />}
        </>
      )}
    </section>
  );
}
