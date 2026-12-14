import "server-only";
import { prisma } from "../db";
import { isLeaguePointsSystem } from "../domain/league-meeting";
import { halves, leadPlaceWords, leagueStory, sharedFigure, type Place } from "../domain/final-report";
import { placeTexts } from "../domain/flight-places";
import { leaguePlayoffs, leagueTable } from "./league";
import type { LeadGroup, LeadLine } from "./event-report-rich";
import type { EventReportRow } from "./event-report";

/**
 * WHO WON A LEAGUE OF CLUBS, for its report (H8, F3, 14 Dec 2026).
 *
 * The report read the public board, whose rows are PLAYERS, and in a league of pairs no player has a match of their own:
 * a finished league named thirty people joint winners on "0 match points". What a league is won by is its table, so this
 * reads the table (`leagueTable`), in the league's own order, and the play-offs where it has them: there the champion is
 * whoever won the final, and the table says who finished top of the season.
 *
 * Null when the tournament is not a league of clubs, and the report is then what it was.
 */
export interface ClubsResult {
  first: Place | null;
  lead: LeadGroup[];
  story: string[];
  columns: string[];
  rows: EventReportRow[];
  rankedBy: string;
}

/** `over`: the season is finished, so a place is won rather than held. `confirmed`: the champion on the honours board. */
export async function clubsResult(
  eventId: string,
  over: boolean,
  confirmed: { championName: string; note: string } | null,
): Promise<ClubsResult | null> {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { leaguePoints: true, leagueMatchBonus: true },
  });
  if (!event || !isLeaguePointsSystem(event.leaguePoints)) return null;
  const [table, playoffs] = await Promise.all([
    leagueTable(eventId, event.leaguePoints, event.leagueMatchBonus),
    leaguePlayoffs(eventId, event.leaguePoints, event.leagueMatchBonus),
  ]);
  if (table.rows.length === 0) return null;

  const started = table.rows.some((r) => r.played > 0 || r.points > 0);
  const figure = (points: number) => `${halves(points)} ${points === 1 ? "point" : "points"}`;
  const at = (place: number) => table.rows.filter((_, i) => table.places[i] === place);
  const held = [...new Set(table.places)].sort((a, b) => a - b);

  const top: Place | null = started ? { names: at(1).map((r) => r.name), figure: sharedFigure(at(1).map((r) => figure(r.points))) } : null;
  // Level on points and placed apart: the league's own chain did it, and that is said.
  const level = at(1).length === 1 && table.rows.some((r, i) => table.places[i] > 1 && r.points === at(1)[0].points);
  // The committee's confirmed champion is the record, over the table and over the final alike.
  const decided = confirmed?.championName.trim() ?? "";
  const champion = playoffs ? decided || (playoffs.champion ? (playoffs.names[playoffs.champion] ?? "") : "") : "";
  const winner: Place | null = decided && !playoffs ? { names: [decided], figure: top?.names.includes(decided) ? top.figure : "" } : top;
  const placeWord = (place: number, shared: boolean) =>
    // With play-offs the top of the table is first in it, and has won nothing by that.
    playoffs && over && place === 1 ? (shared ? "Joint first" : "First") : leadPlaceWords(place, shared, over);

  /** The table's own podium. A title the committee confirmed between clubs nothing separates is the first of them. */
  const lines: LeadLine[] = !started
    ? []
    : held
        .filter((place) => place <= 3)
        .flatMap((place): LeadLine[] => {
          const clubs = at(place);
          const points = sharedFigure(clubs.map((r) => figure(r.points)));
          const named = place === 1 && clubs.length > 1 && !playoffs ? clubs.find((r) => r.name === decided) : undefined;
          if (named) {
            const rest = clubs.filter((r) => r !== named);
            return [
              { place: leadPlaceWords(1, false, over), names: [named.name], figure: points, how: confirmed?.note.trim() ?? "" },
              { place: leadPlaceWords(2, rest.length > 1, over), names: rest.map((r) => r.name), figure: points, how: "" },
            ];
          }
          return [
            {
              place: placeWord(place, clubs.length > 1),
              names: clubs.map((r) => r.name),
              figure: points,
              how: place === 1 && level ? "in the league's own order" : "",
            },
          ];
        });

  const lead: LeadGroup[] = [
    ...(champion ? [{ label: "Play-offs", lines: [{ place: "Champion", names: [champion], figure: "", how: confirmed?.note.trim() || "won the final" }] }] : []),
    ...(lines.length ? [{ label: playoffs ? "Season table" : "Overall", lines }] : []),
  ];

  const shown = placeTexts(table.places);
  const first: Place | null = champion ? { names: [champion], figure: "" } : playoffs && over ? null : winner;
  return {
    first,
    lead,
    story: leagueStory({ over, top: winner, champion, playoffs: playoffs !== null, byOrder: level }),
    columns: ["Played", "Won", "Points"],
    rows: !started
      ? []
      : table.rows.map((r, i) => ({
          place: shown[i] ?? "",
          name: r.name,
          cells: [String(r.played), String(r.won), halves(r.points)],
          note: "",
          first: first !== null && first.names.includes(r.name),
        })),
    rankedBy: table.orderNote.replace(/\.$/, ""),
  };
}
