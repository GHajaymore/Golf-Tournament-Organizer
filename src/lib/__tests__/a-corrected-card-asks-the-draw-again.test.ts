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
  /\b(prisma|tx|db)\.(match|matchScorecard|teamScorecard|scorecard|roundHandicap)\.(upsert|create|createMany|update|updateMany|updateManyAndReturn|delete|deleteMany)\(|\b(writeScorecard|writeTeamCard|writeMatchSideCard|writeTappedHoles|certifyCard|reworkSide|saveScorecard|saveTeamScorecard|drawSideMatches|putMatchAt)\(/;
const ASKS = /\bdrawAgain(IfClosed)?\(/;
const TAKES_BACK = /\btakeBackAwards(With|IfChanged)?\(/;


/**
 * EVERY DOOR, HOWEVER FAR FROM THE WRITE (13 Dec 2026). It read the exported actions for a write or a writer named above, so
 * a door that went through a helper of its own file, and that through a service nobody had named, was not seen at all:
 * `setMatchCourse` -> `putMatchAt` -> `moveMatchTo`, which works a closed round's result again. Now a service that writes a
 * result is found by what it writes, whoever calls it is one too, and a door is read with the helpers it calls.
 */
type Fn = { file: string; name: string; exported: boolean; body: string };
const functionsOf = (file: string, src: string): Fn[] => {
  const at = [...`\n${src}`.matchAll(/\n(export )?(?:async )?function (\w+)/g)];
  return at.map((m, i) => ({ file, name: m[2], exported: !!m[1], body: `\n${src}`.slice(m.index!, at[i + 1]?.index) }));
};
const calls = (body: string): Set<string> => new Set([...body.matchAll(/(?<![.\w]|function )(\w+)\(/g)].map((m) => m[1]));
/** A stored result changed: holes, strokes or a concession put over a row that is already there. */
function writesAResult(body: string): boolean {
  return [...body.matchAll(/\b\w+\.(?:match|matchScorecard|teamScorecard|scorecard)\.(?:upsert|update|updateMany|updateManyAndReturn)\(/g)].some((m) => {
    let depth = 1;
    let i = m.index! + m[0].length;
    const from = i;
    for (; i < body.length && depth > 0; i += 1) depth += body[i] === "(" ? 1 : body[i] === ")" ? -1 : 0;
    // Its data named elsewhere (`data`, `data: written`) is not read here, so it counts.
    // So does a write held to the result it read (`asRead`), whose columns are named in that one place.
    return /\b(holes|strokes|forfeitedBy)\s*[:,]/.test(body.slice(from, i)) || /\.\.\.asRead\(/.test(body.slice(from, i)) || /\bdata(?::\s*[^\s{]|\s*[,}])/.test(body.slice(from, i));
  });
}
/** The services a result is written through: those that write one, and those that call them. */
function sinksOf(services: Fn[]): Set<string> {
  const sinks = new Set(services.filter((f) => writesAResult(f.body)).map((f) => f.name));
  for (let before = -1; before !== sinks.size; ) {
    before = sinks.size;
    for (const f of services) if ([...calls(f.body)].some((c) => sinks.has(c))) sinks.add(f.name);
  }
  return sinks;
}

/** `beside` is what the doors were parted from: services read with a door that calls them, as a helper of its own file is. */
function writers(files: Record<string, string>, sinks: ReadonlySet<string> = new Set(), beside: Fn[] = []) {
  return Object.entries(files).flatMap(([file, src]) => {
    const all = functionsOf(file, src);
    const helpers = new Map([...beside, ...all.filter((f) => !f.exported)].map((f) => [f.name, f]));
    const whole = (f: Fn): string => {
      const seen = new Set<string>();
      const bodies = [f.body];
      for (let i = 0; i < bodies.length; i += 1) {
        for (const c of calls(bodies[i])) {
          const helper = helpers.get(c);
          if (helper && !seen.has(c)) {
            seen.add(c);
            bodies.push(helper.body);
          }
        }
      }
      return bodies.join("");
    };
    return all
      .filter((f) => f.exported)
      .map((f) => ({ name: `${file} ${f.name}`, body: whole(f) }))
      .filter((w) => WRITES.test(w.body) || [...calls(w.body)].some((c) => sinks.has(c)));
  });
}

const THE_PLAYERS_DOOR = "a player's door: a closed round takes no more scores from it";
const THROUGH_THE_ONE = "each card goes through the one save, which asks";
const A_DISPUTE = "changes nobody's score; the Committee settling it asks";
const A_PAIRING = "makes or places a pairing; writes no result";
const A_LEAGUE = "a club league publishes no draw: its play-offs are read from the table each time (`leaguePlayoffs`)";
const EXEMPT: Record<string, string> = {
  "committee-figure.ts correctRoundStrokes": "refuses a closed round itself (`correctionClosedSaid`)",
  "courses.ts setEventCourses": "chooses courses; writes no score",
  "courses.ts setStageCourse": "refused once the round has a score (`roundRefusal`), so there is no result to correct",
  "courses.ts chooseCoursePlayed": "refuses a closed round itself (`closedRefusal`, held below), and takes the prizes back as it writes (`takeBackAwardsWith`)",
  "rounds.ts saveRound": "refused once the round has a score, as each of its parts is on its own (`roundJudgeFor`), so there is no result to correct",
  "cup.ts addCupMatch": A_PAIRING,
  "cup.ts removeCupMatch": "a cup is drawn by its captains; no knockout qualifies from it",
  "league.ts drawLeagueWeek": A_PAIRING,
  "league.ts markAbsentPair": A_LEAGUE,
  "league.ts setLeagueSettings": A_LEAGUE,
  "league.ts withdrawPair": "takes away only a match with no result: a card, a result or a win unopposed refuses it",
  "match-setup.ts createMatch": A_PAIRING,
  "teams.ts generateTeamMatches": A_PAIRING,
  "tournament.ts createSingleMatch": A_PAIRING,
  "tournament.ts setStageHoles": "refused once the round has a score, again under the lock (`changeRoundHoles`): it makes a round's unplayed matches as long as the round",
  "tournament.ts createThirdPlaceMatch": A_PAIRING,
  "owner.ts refreshDemoClub": "builds the invented demo club again; nobody's result is corrected",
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
  const read = (dir: string) => Object.fromEntries(readdirSync(dir).filter((n) => n.endsWith(".ts")).map((n) => [n, readSource(`${dir}/${n}`)]));
  const services = Object.entries(read("src/lib/services")).flatMap(([file, src]) => functionsOf(file, src));
  const sinks = sinksOf(services);
  // Parted from `courses.ts` on 20 Dec 2026: they ask for their doors, so a door is still read with them.
  const beside = ["corrected-card.ts", "match-played-at.ts"].flatMap((file) => functionsOf(file, readSource(`src/lib/services/${file}`)));
  const all = writers(read("src/app/actions"), sinks, beside);

  it("CONTROL: the sweep finds the score writers, and sees a planted one that does not ask", () => {
    const names = all.map((w) => w.name);
    for (const known of ["saveScorecard", "saveMatchHoles", "applyMatchResult", "forfeitMatch", "clearMatch", "saveMatchScorecard", "saveTeamScorecard", "importScores", "importTeamScores", "setRoundHandicapOverride"]) {
      expect(names).toContain(`tournament.ts ${known}`);
    }
    const planted = writers({ "zz.ts": "\nexport async function zzSave() {\n  await writeScorecard({});\n}\n" });
    expect(planted.filter((w) => !ASKS.test(w.body)).map((w) => w.name)).toEqual(["zz.ts zzSave"]);
  });

  it("CONTROL: a door two calls from the write is seen, and is read with its own file's helpers", () => {
    expect([...sinks]).toEqual(expect.arrayContaining(["writeScorecard", "writeTappedHoles", "writeTeamCard", "writeMatchSideCard", "deriveMatchFromItsCards", "recomputeTeamMatch"]));
    // The shape that slipped by: the door, a helper below it in the file, a service by another name, and the write in a third.
    const moved = sinksOf([
      ...functionsOf("zz-venue.ts", "export async function zzMove(id) {\n  return zzWork(id);\n}\nasync function zzWork(id) {\n  await db.match.update({ where: { id }, data: { holes: \"[]\" } });\n}\n"),
      ...functionsOf("zz-read.ts", "export async function zzRead(id) {\n  return db.match.update({ where: { id }, data: { courseId: \"\" } });\n}\n"),
    ]);
    expect([...moved].sort()).toEqual(["zzMove", "zzWork"]);
    const door = (helper: string) => writers({ "zz.ts": `export async function zzFix(id) {\n  return zzPut(id);\n}\nexport async function zzLook(id) {\n  return id;\n}\nasync function zzPut(id) {\n  ${helper}\n}\n` }, moved);
    expect(door("await zzMove(id);").map((w) => [w.name, TAKES_BACK.test(w.body)])).toEqual([["zz.ts zzFix", false]]);
    expect(door("await zzMove(id);\n  await takeBackAwardsIfChanged(e, s, stood, C);").map((w) => [w.name, TAKES_BACK.test(w.body)])).toEqual([["zz.ts zzFix", true]]);
  });

  it("CONTROL: a door whose asking is done in a service beside it is seen, and asks only while that service does", () => {
    // Read without them each still writes a result, and no longer asks.
    const parted = writers(read("src/app/actions"), sinks);
    for (const door of ["saveClubCourse", "applySourceCard", "setMatchCourse", "nameMatchVenue"]) {
      const together = all.find((w) => w.name === `courses.ts ${door}`);
      expect(together && ASKS.test(together.body) && TAKES_BACK.test(together.body), door).toBe(true);
      const alone = parted.find((w) => w.name === `courses.ts ${door}`);
      expect(alone && !ASKS.test(alone.body), door).toBe(true);
    }
  });

  it("each one asks, or says why it need not", () => {
    expect(all.filter((w) => !ASKS.test(w.body) && !EXEMPT[w.name]).map((w) => w.name)).toEqual([]);
  });

  it("names nobody who has gone, or who now asks", () => {
    const quiet = new Set(all.filter((w) => !ASKS.test(w.body)).map((w) => w.name));
    expect(Object.keys(EXEMPT).filter((n) => !quiet.has(n))).toEqual([]);
  });

  /**
   * AND TAKES BACK A PRIZE GIVEN ON THE OLD RESULT (G4, 13 Dec 2026). Every door that writes a result compares the round as
   * it stood before its write with the round after it, or takes the awards back outright, or is named here, or above, with
   * why its press moves no result that can have been awarded. A player's door has no such reason: its round is open, and a
   * knockout decided in its Final has had its prizes given with the medal before it never closed (S1 of the review of #1775).
   */
  const COMPARES = /const stood = await resultsUnderAwards\(eventId, [\w.]+\);[\s\S]*takeBackAwardsIfChanged\(eventId, [\w.]+, stood, SCORE_CORRECTED\);\s*(if \(written > 0\) )?await drawAgainIfClosed\(/;
  /** The same at a door that asks no draw: read before the write, compared after it. */
  const COMPARES_HERE = /const stood = await resultsUnderAwards\([\w.]+, [\w.]+\);[\s\S]*takeBackAwardsIfChanged\([\w.]+, [\w.]+, stood, SCORE_CORRECTED, session\.playerName\);/;
  const MOVES_NO_AWARD: Record<string, string> = {
    "teams.ts reworkSideAllowance": "refuses a finished round itself (`reworkFinishedRefusal`)",
    "tournament.ts setRoundHandicapOverride": "refused once a card is in (`roundHasReturnedCard`)",
    "tournament.ts confirmMatch": "settles a dispute by letting the score stand",
    "tournament.ts approveScorecard": "settles a dispute by letting the score stand",
  };
  const needNot = (name: string) => MOVES_NO_AWARD[name] ?? (EXEMPT[name] === THE_PLAYERS_DOOR ? undefined : EXEMPT[name]);
  const standsUnder = (w: { name: string; body: string }) => !TAKES_BACK.test(w.body);

  it("each one takes back a prize given on the result it changed, or says why it need not", () => {
    expect(all.filter((w) => standsUnder(w) && !needNot(w.name)).map((w) => w.name)).toEqual([]);
    expect(Object.keys(MOVES_NO_AWARD).filter((n) => !all.some((w) => w.name === n && standsUnder(w))), "a name that has gone, or now takes it back").toEqual([]);
    for (const [name] of Object.entries(EXEMPT).filter(([, why]) => why === THE_PLAYERS_DOOR)) expect(all.find((w) => w.name === name)!.body, name).toMatch(COMPARES_HERE);
    for (const known of ["saveScorecard", "saveMatchHoles", "applyMatchResult", "saveMatchScorecard", "saveTeamScorecard", "importScores", "importTeamScores"]) {
      expect(all.find((w) => w.name === `tournament.ts ${known}`)!.body, known).toMatch(COMPARES);
    }
    // CONTROL: one that leaves the prize standing is seen.
    const planted = writers({ "zz.ts": "\nexport async function zzSave() {\n  await writeScorecard({});\n  await drawAgainIfClosed(eventId, stageId);\n}\n" });
    expect(planted.filter(standsUnder).map((w) => w.name)).toEqual(["zz.ts zzSave"]);
  });

  it("a match's venue corrected asks, through the one write behind both its doors", () => {
    const put = readSource("src/lib/services/match-played-at.ts").split("async function putMatchAt(")[1].split(/\n\}\r?\n/)[0];
    // The prizes and the draw are asked of what the correction CHANGED: read before the match moves, compared after it.
    expect(put).toMatch(/const stood = await resultsUnderAwards\(eventId, match\.stageId\);\s*const moved = await moveMatchTo\([\s\S]*if \(moved\.holes\) \{[\s\S]*takeBackAwardsIfChanged\(eventId, match\.stageId, stood, SCORE_CORRECTED[\s\S]*drawAgainIfClosed\(/);
  });

  it("a corrected card tells the board, and then asks the prizes and the draw, for a round where a result moved", () => {
    const write = readSource("src/lib/services/corrected-card.ts").split("export async function writeScoringCard(")[1].split(/\n\}\r?\n/)[0];
    expect(write).toMatch(/if \(moved\) \{\s*boardChanged\(eventId\);\s*await takeBackAwardsIfChanged\(eventId, stageId, round\.stood, SCORE_CORRECTED\);\s*await drawAgainIfClosed\(eventId, stageId\);\s*\}/);
  });

  it("a course chosen for a round already scored is refused on a closed round, and writes only with the prizes taken back", () => {
    const service = readSource("src/lib/services/round-course-put-right.ts");
    expect(service.split("async function inTheWay(")[1].split(/\n\}\r?\n/)[0]).toMatch(/const cut = cutsMadeAfter\(stages\);\s*const closed = new Set\(stages\.filter\(\(s\) => s\.closedAt !== null \|\| cut\.has\(s\.id\)\)[^;]*;\s*if \(closed\.has\(stageId\)\) return closedRefusal\(round\);/);
    const press = service.split("export async function chooseTheCourseItWasPlayedOn(")[1].split(/\n\}\r?\n/)[0];
    expect(press).toMatch(/takeBackAwardsWith\(eventId, [^,]+, async \(tx\) => \{[\s\S]*inTheWay\(eventId, stageId, label, tx\);\s*if \(shut\) return no\(shut\);[\s\S]*tx\.match\.updateMany\(/);
    expect(press.slice(0, press.indexOf("takeBackAwardsWith("))).not.toMatch(WRITES);
  });

  it("the points for a win ask too, as who qualifies does", () => {
    const saveScoring = readSource("src/app/actions/tournament.ts").split("\nexport async function ").find((b) => b.startsWith("saveScoring("));
    expect(saveScoring).toMatch(ASKS);
    expect(readSource("src/lib/services/scorecard-write.ts").split("\nexport async function ").find((b) => b.startsWith("certifyCard("))).toMatch(ASKS);
  });
});
