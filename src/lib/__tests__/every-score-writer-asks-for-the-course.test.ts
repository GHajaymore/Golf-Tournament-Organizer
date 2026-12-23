import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * EVERY WRITER OF A SCORE ASKS WHETHER THE ROUND HAS A COURSE (G6 of the course design, 19 Dec 2026).
 *
 * Asked only on the screen, a second course added after the draw let a score in by the next door: a typed margin, a file, a card
 * sent later from a phone with no signal. So the writers are found from source, as `every-score-writer-asks-the-completed-lock`
 * finds them: each asks `courseNotChosenRefusal` before its first write, goes through the card sink that does, or is named here with
 * the fact that makes it no score.
 */
const WRITES =
  /\b(writeScorecard|writeTeamCard|writeMatchSideCard|writeTappedHoles|finalResultWrite)\(|\b(prisma|tx|db)\.match\.(update|updateMany)\([^;]*\bholes:|\b(prisma|tx|db)\.(scorecard|teamScorecard|matchScorecard)\.(upsert|create|createMany|update|updateMany)\(/;
const ASKS = /\bcourseNotChosenRefusal\(|\bwriteScorecard\(/;

const NOT_A_SCORE: Record<string, string> = {
  "play.ts disputePlayCard": "a player questions a card: its status only",
  "tournament.ts disputeScorecard": "a card is questioned: its status only",
  "tournament.ts approveScorecard": "a card is accepted: its status only",
  "tournament.ts approveRound": "the round's cards are accepted: their status only",
  "tournament.ts reopenScorecard": "a card is opened again: its status only",
  "tournament.ts clearRoundScores": "takes scores out, and puts back a cut field's empty rows",
  "league.ts markAbsentPair": "a pair that did not turn up: no hole was played, so no stroke is given",
  "league.ts setLeagueSettings": "the points of those absent pairs, worked again",
};

const ACTIONS = "src/app/actions";
const inActions = () => Object.fromEntries(readdirSync(ACTIONS).filter((n) => n.endsWith(".ts")).map((n) => [n, readSource(`${ACTIONS}/${n}`)]));

function writersIn(files: Record<string, string>) {
  return Object.entries(files).flatMap(([file, src]) =>
    src
      .split(/\nexport async function /)
      .slice(1)
      .filter((body) => WRITES.test(body))
      .map((body) => ({ name: `${file} ${body.slice(0, body.indexOf("(")).trim()}`, body })),
  );
}
const asksFirst = (body: string) => {
  const ask = body.search(ASKS);
  return ask >= 0 && ask <= body.search(WRITES);
};

describe("no score goes into a round nobody has chosen a course for", () => {
  const writers = writersIn(inActions());

  it("CONTROL: the sweep finds every door a score comes in by, and sees one that does not ask", () => {
    const found = writers.map((w) => w.name);
    for (const door of [
      "tournament.ts saveScorecard",
      "tournament.ts saveMatchHoles",
      "tournament.ts applyMatchResult",
      "tournament.ts saveMatchScorecard",
      "tournament.ts saveTeamScorecard",
      "tournament.ts importScores",
      "tournament.ts importTeamScores",
      "play.ts savePlayCard",
      "play.ts savePlayMatchHoles",
      "play.ts savePlayMatchResult",
      "play.ts savePlayMatchCard",
    ]) {
      expect(found, door).toContain(door);
    }
    const planted = writersIn({
      "zz.ts":
        "\nexport async function zzNever(id: string) {\n  await prisma.scorecard.upsert({ where: { id } });\n}\n" +
        "\nexport async function zzTooLate(id: string) {\n  await prisma.scorecard.upsert({ where: { id } });\n  await courseNotChosenRefusal(id, null, \"staff\");\n}\n",
    });
    expect(planted.map((w) => [w.name, asksFirst(w.body)])).toEqual([["zz.ts zzNever", false], ["zz.ts zzTooLate", false]]);
  });

  it("each asks before its first write, or is named with the reason it is no score", () => {
    const silent = writers.filter((w) => !asksFirst(w.body) && !(w.name in NOT_A_SCORE)).map((w) => w.name);
    expect(silent, "ask courseNotChosenRefusal(stageId, matchId, reader) before the write, or name it above with its reason").toEqual([]);
  });

  it("a name above is still a writer, and still does not ask", () => {
    const still = writers.filter((w) => !asksFirst(w.body)).map((w) => w.name);
    for (const name of Object.keys(NOT_A_SCORE)) expect(still, name).toContain(name);
  });

  it("the card's own sink asks before it writes, for every caller it has", () => {
    const sink = readSource("src/lib/services/scorecard-write.ts").split("export async function writeScorecard(")[1];
    const ask = sink.indexOf("courseNotChosenRefusal(");
    expect(ask).toBeGreaterThan(0);
    expect(ask).toBeLessThan(sink.search(/\bdb\.scorecard\.|\btx\.scorecard\.|\bswapCard\(|\bscoreWrite\(/));
  });
});
