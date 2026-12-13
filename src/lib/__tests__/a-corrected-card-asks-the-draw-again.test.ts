import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * EVERY PRESS THAT CHANGES A RESULT ASKS THE PUBLISHED DRAW AGAIN (PE review of train 42, 12 Dec 2026).
 *
 * A draw is written down when the qualifying round is closed. A card corrected after that changed who had qualified and
 * not who was in the draw, and nothing said so. The score writers are read out of the source, not listed, so the next one
 * written is red here until it asks (`drawAgainIfClosed`) or is named below with the fact that makes it not need to.
 */
const WRITES =
  /\b(prisma|tx|db)\.(match|matchScorecard|teamScorecard|scorecard|roundHandicap)\.(upsert|create|createMany|update|updateMany|delete|deleteMany)\(|\b(writeScorecard|writeTeamCard|writeMatchSideCard|writeTappedHoles|putMatchAt|certifyCard|reworkSide|saveScorecard|saveTeamScorecard)\(/;
const ASKS = /\bdrawAgain(IfClosed)?\(/;

function writers(files: Record<string, string>) {
  return Object.entries(files).flatMap(([file, src]) =>
    src
      .split(/\nexport async function /)
      .slice(1)
      .map((body) => ({ name: `${file} ${body.slice(0, body.indexOf("(")).trim()}`, body }))
      .filter((w) => WRITES.test(w.body)),
  );
}

const THE_PLAYERS_DOOR = "a player's door: a closed round takes no more scores from it";
const THROUGH_THE_ONE = "each card goes through the one save, which asks";
const A_DISPUTE = "changes nobody's score; the Committee settling it asks";
const A_PAIRING = "makes or places a pairing; writes no result";
const THE_VENUE = "through `putMatchAt`, the one write of a match's venue, which asks when the result moved";
const EXEMPT: Record<string, string> = {
  "committee-figure.ts correctRoundStrokes": "refuses a closed round itself (`correctionClosedSaid`)",
  "courses.ts setEventCourses": "chooses courses; writes no score",
  "courses.ts setStageCourse": "refused once the round has a score (`roundRefusal`), so there is no result to correct",
  "courses.ts setMatchCourse": THE_VENUE,
  "courses.ts nameMatchVenue": THE_VENUE,
  "cup.ts addCupMatch": A_PAIRING,
  "cup.ts removeCupMatch": "a cup is drawn by its captains; no knockout qualifies from it",
  "league.ts drawLeagueWeek": A_PAIRING,
  "match-setup.ts createMatch": A_PAIRING,
  "teams.ts generateTeamMatches": A_PAIRING,
  "tournament.ts createSingleMatch": A_PAIRING,
  "tournament.ts createThirdPlaceMatch": A_PAIRING,
  "play.ts savePlayMatchHoles": THE_PLAYERS_DOOR,
  "play.ts savePlayMatchResult": THE_PLAYERS_DOOR,
  "play.ts savePlayMatchCard": THE_PLAYERS_DOOR,
  "play.ts savePlayCard": THE_PLAYERS_DOOR,
  "play.ts certifyPlayCard": "through `certifyCard`, which asks when the card was in dispute",
  "play.ts confirmPlayMatch": "signs a result as it stands; one in dispute is the Committee's to settle",
  "play.ts disputePlayMatch": A_DISPUTE,
  "play.ts disputePlayCard": A_DISPUTE,
  "tournament.ts disputeMatch": A_DISPUTE,
  "tournament.ts disputeScorecard": A_DISPUTE,
  "tournament.ts saveScorecards": THROUGH_THE_ONE,
  "tournament.ts saveTeamScorecards": THROUGH_THE_ONE,
  "tournament.ts keepMyMatchCard": THROUGH_THE_ONE,
  "tournament.ts updateSignup": "a casual round's handicap alone, and a casual round has no knockout",
  "tournament.ts certifyScorecard": "through `certifyCard`, which asks when the card was in dispute",
  "tournament.ts confirmMatches": "leaves out a result in dispute, and signs the rest as they stand",
  "tournament.ts approveRound": "leaves out a card in dispute, and signs the rest as they stand",
  "tournament.ts clearRoundScores": "refuses a closed round itself (`finishedRefusal`)",
  "tournament.ts applyRoundHandicapToRest": "writes only rounds nobody has a card in",
};

describe("a score corrected after its round is closed asks the knockout draw again", () => {
  const all = writers(
    Object.fromEntries(
      readdirSync("src/app/actions")
        .filter((n) => n.endsWith(".ts"))
        .map((n) => [n, readSource(`src/app/actions/${n}`)]),
    ),
  );

  it("CONTROL: the sweep finds the score writers, and sees a planted one that does not ask", () => {
    const names = all.map((w) => w.name);
    for (const known of ["saveScorecard", "saveMatchHoles", "applyMatchResult", "forfeitMatch", "clearMatch", "saveMatchScorecard", "saveTeamScorecard", "importScores", "importTeamScores", "setRoundHandicapOverride"]) {
      expect(names).toContain(`tournament.ts ${known}`);
    }
    const planted = writers({ "zz.ts": "\nexport async function zzSave() {\n  await writeScorecard({});\n}\n" });
    expect(planted.filter((w) => !ASKS.test(w.body)).map((w) => w.name)).toEqual(["zz.ts zzSave"]);
  });

  it("each one asks, or says why it need not", () => {
    expect(all.filter((w) => !ASKS.test(w.body) && !EXEMPT[w.name]).map((w) => w.name)).toEqual([]);
  });

  it("names nobody who has gone, or who now asks", () => {
    const quiet = new Set(all.filter((w) => !ASKS.test(w.body)).map((w) => w.name));
    expect(Object.keys(EXEMPT).filter((n) => !quiet.has(n))).toEqual([]);
  });

  it("a match's venue corrected asks, through the one write behind both its doors", () => {
    const put = readSource("src/app/actions/courses.ts").split("async function putMatchAt(")[1].split(/\n\}\r?\n/)[0];
    expect(put).toMatch(/moveMatchTo\([\s\S]*drawAgainIfClosed\(/);
  });

  it("the points for a win ask too, as who qualifies does", () => {
    const saveScoring = readSource("src/app/actions/tournament.ts").split("\nexport async function ").find((b) => b.startsWith("saveScoring("));
    expect(saveScoring).toMatch(ASKS);
    expect(readSource("src/lib/services/scorecard-write.ts").split("\nexport async function ").find((b) => b.startsWith("certifyCard("))).toMatch(ASKS);
  });
});
