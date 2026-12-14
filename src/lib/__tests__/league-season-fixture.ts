type Row = Record<string, unknown>;

/**
 * A LEAGUE OF FIVE CLUBS, worked by hand (hunt H8, 13 Dec 2026): ten nine-hole weeks, every two clubs meeting twice, three
 * pairs a club, one club resting each week. A match is one letter, from the side named first: W won 1 up, L lost 1 down,
 * T won 5&4, X lost 5&4, E level. Laid into `stand-in-db`; nothing here is a real person or a real club.
 */
const CODE: Record<string, string> = { W: "AHHHHHHHH", L: "BHHHHHHHH", T: "AAAAA....", X: "BBBBB....", E: "ABHHHHHHH" };
export const WEEKS = [
  ["AB WET", "CD LTE"], ["AC ELL", "BE TWX"], ["AD WWE", "CE EEE"], ["AE EEL", "BD TTL"], ["BC WLE", "DE WTE"],
  ["BA WWL", "DC ELW"], ["CA LLL", "EB EWL"], ["DA LEE", "EC WEL"], ["EA WWE", "DB LLE"], ["CB WWW", "ED WWE"],
];
export const CLUBS = ["A", "B", "C", "D", "E"];
export const holesOf = (code: string) => JSON.stringify([...CODE[code]].map((h) => (h === "." ? null : h)));
export const BLANK = JSON.stringify(Array(9).fill(null));

type Fake = { db: Record<string, Row[]>; add: (model: string, row: Row) => Row };

/** `drawn` false: the pairs are put up and no week is drawn. Match ids are `m<week>-<meeting>-<pair>`, pairs `s<week><club><pair>`. */
export function setUpLeague(fake: Fake, weeks: string[][], ev: Row = {}, drawn = true) {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.add("Organization", { id: "o", name: "zz league", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz thursday league", dates: "", format: "stroke", course: "zz", city: "", address: "", regDeadline: "",
    shareToken: "zz", status: "live", shape: "series", leaguePoints: "match", leaguePairs: 3, customPars: JSON.stringify(Array(18).fill(4)),
    customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)), createdAt: new Date("2026-12-12T10:00:00Z"), ...ev,
  });
  CLUBS.forEach((c, i) => {
    fake.add("Group", { id: c, eventId: "e", name: `zz ${c}`, position: i });
    for (let p = 0; p < 6; p++) {
      fake.add("Player", { id: `${c}${p}`, eventId: "e", name: `zz ${c}${p}`, email: `${c}${p}@example.invalid`, handicap: 0, seed: 1, status: "confirmed", groupId: c });
    }
  });
  fake.add("Group", { id: "car", eventId: "e", name: "zz fixtures", position: 9, isCarrier: true });
  weeks.forEach((week, i) => {
    fake.add("Stage", {
      id: `s${i}`, eventId: "e", position: i, type: "Round Robin", format: "Four-Ball", holes: 9, nine: i % 2 ? "back" : "front",
      scoringBasis: "gross", handicapAllowance: 100, matchKeptBy: "holes",
    });
    for (const m of week) {
      for (const club of m.slice(0, 2)) {
        for (let k = 0; k < 3; k++) {
          fake.add("Team", { id: `s${i}${club}${k}`, eventId: "e", stageId: `s${i}`, name: `zz ${club} pair ${k + 1}`, seed: k + 1, clubGroupId: club });
          for (const j of [0, 1]) fake.add("TeamMember", { teamId: `s${i}${club}${k}`, playerId: `${club}${k * 2 + j}`, position: j });
        }
      }
    }
    if (!drawn) return;
    week.forEach((m, r) =>
      [...m.slice(3)].forEach((c, k) =>
        fake.add("Match", {
          id: `m${i}-${r}-${k}`, eventId: "e", stageId: `s${i}`, groupId: "car", round: r + 1, playerAId: "", playerBId: "",
          teamAId: `s${i}${m[0]}${k}`, teamBId: `s${i}${m[1]}${k}`, holes: holesOf(c), scoreStatus: "confirmed", scoredAt: new Date("2026-12-12T20:00:00Z"),
        }),
      ),
    );
  });
}

/** The same weeks kept on cards: everybody level with par, but where his pair wins the hole its first player has a birdie. */
export function onCards(fake: Fake) {
  for (const s of fake.db.Stage) s.matchKeptBy = "cards";
  for (const m of fake.db.Match) {
    const holes = JSON.parse(m.holes as string) as (string | null)[];
    for (const [side, w] of [[m.teamAId, "A"], [m.teamBId, "B"]] as const) {
      for (const mem of fake.db.TeamMember.filter((t) => t.teamId === side)) {
        fake.add("TeamScorecard", {
          eventId: "e", stageId: m.stageId, teamId: side, playerId: mem.playerId,
          strokes: JSON.stringify(holes.map((h) => (h === null ? null : h === w && mem.position === 0 ? 3 : 4))),
        });
      }
    }
  }
}
