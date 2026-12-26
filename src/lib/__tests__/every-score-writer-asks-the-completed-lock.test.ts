import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readSource } from "./source";

/**
 * EVERY SCORE WRITER ASKS THE ONE COMPLETED-TOURNAMENT CHECK (WA-7, QA gate on #1485).
 *
 * A completed competition's result is final (Rule 20.2e) and the Golf Pro ruled that NO score write is accepted until it
 * is reopened. The gate found writers by hand, three times: the console's card, then six others, then five more. So this
 * ENUMERATES them from source instead of from a list: every exported action in `src/app/actions` that writes the
 * score tables (a match, a match card, a side's card, a stroke card) or calls the card sink must either ask
 * `refuseScoreWriteIfCompleted` (services/tournament-status.ts), reach it through `writeScorecard`, or be named in
 * EXEMPT with the FACT that makes it not a score write. A seventh writer added later is red here until it does one.
 */

/**
 * THE RESULT TABLES, not only the score ones (the data audit, 6 Dec 2026, items 4 and 5): a completed event's result moved
 * through a knockout's winner, a dispute, a reopen, an approval and a disqualification, none of which write a stroke. So the
 * sweep reads every table a result is made of — a match and its card, a side's card, a stroke card, a bracket's winner and
 * its report, a play-off hole, a round's frozen handicap — and a player's STATUS (a disqualification takes the result off
 * every board). The card sink and the knockout sinks (`clearTieResult`, `writeBracketWinner`, and the five that write under the event's
 * lock: `recordTieUnderLock`, `recordLoneWinnerUnderLock`, `fileTieReportUnderLock`, `approveTieReportUnderLock`, `setTieReportAsideUnderLock`) count as writes too, so an
 * action that reaches a table through a helper is found; so does `reworkSide` (F-1515-2), which writes a side's frozen
 * `RoundHandicap.frozenAllowance` for `reworkSideAllowance`. And the two writers that take a round's matches with it when its
 * venue or its holes change (`writeRoundVenue`, `roundHolesOn`), which a round's one save calls on its own transaction.
 *
 * A COURSE'S CARD is one too (H13-2, 18 Dec 2026): `writeScoringCard` works every match decided on the old card again, in every
 * tournament of the club's on that course. It asks for each tournament, inside, because one save reaches several and the
 * completed ones are left out and named rather than refusing the card. Its own order is held below.
 *
 * THE COURSE A SCORED ROUND WAS PLAYED ON is the third (19 Dec 2026): `chooseTheCourseItWasPlayedOn` works every player's strokes
 * and every match of the round again. It asks inside, in words of its own, once for the question and again under the lock.
 */
const WRITES =
  /\b(prisma|tx|db)\.(match|matchScorecard|teamScorecard|scorecard|bracketWinner|bracketReport|leaguePlayoffHole|roundHandicap)\.(upsert|create|createMany|update|updateMany|updateManyAndReturn|delete|deleteMany)\(|\b(prisma|tx|db)\.player\.(update|updateMany)\(\s*\{[^;]*\bstatus\b|\b(writeScorecard|writeTeamCard|writeMatchSideCard|certifyCard|flagCard|clearTieResult|writeBracketWinner|recordTieUnderLock|recordLoneWinnerUnderLock|fileTieReportUnderLock|approveTieReportUnderLock|setTieReportAsideUnderLock|reworkSide|drawSideMatches|putMatchAt|matchPlayedAt|writeRoundVenue|roundHolesOn|workAgainOnTheNewCard|writeScoringCard|chooseTheCourseItWasPlayedOn)\(|\bfirstPlacePlayoffs: storePlayoffs\(/;
/** The one completed-tournament check (or its completion-only sibling, which a league's `sides` lock and a cup's lock use). */
const ASKS = /\brefuseScoreWriteIfCompleted\(|\bmatchVenueRefusal\(|\brefuseIfCompleted\(|\bwriteScorecard\(|\bwriteScoringCard\(|\bchooseTheCourseItWasPlayedOn\(/;

/** Every exported action in a source text that writes a result table, with its body. */
export function scoreWriters(files: Record<string, string>): Array<{ file: string; name: string; body: string }> {
  const out: Array<{ file: string; name: string; body: string }> = [];
  for (const [file, src] of Object.entries(files)) {
    for (const part of src.split(/\nexport async function /).slice(1)) {
      const name = part.slice(0, part.indexOf("(")).trim();
      if (WRITES.test(part)) out.push({ file, name, body: part });
    }
  }
  return out;
}

/** The check comes BEFORE the first write: an action that writes and then asks has already changed the result. */
export function asksBeforeWriting(body: string): boolean {
  const ask = body.search(ASKS);
  const write = body.search(WRITES);
  return ask >= 0 && ask <= write;
}

/** Writers that need no completion check, each with the fact that makes it so. */
const EXEMPT: Record<string, string> = {
  // Pairings and venues: set-up of the draw, which the draw / cup / sides locks ask. They write no stroke and no result.
  "courses.ts setEventCourses": "chooses courses; writes no score",
  "courses.ts setStageCourse": "moves a round, and the matches following it, before it has a score and before completion; asks `roundRefusal`",
  "rounds.ts saveRound": "the same venue, holes, format and day in one save, before the round has a score and before completion; asks the rounds rule for each",
  "match-setup.ts createMatch": "creates a pairing; asks the draw lock",
  "teams.ts generateTeamMatches": "creates pairings; asks the draw lock",
  "tournament.ts createThirdPlaceMatch": "creates a pairing; asks the draw lock",
  // Entry is the field's, not the result's: these set who is in the field and ask the `field` scope (`fieldRefusal`), which a
  // completed tournament holds. (A DISQUALIFICATION is a result and is NOT here: it asks the check.)
  "tournament.ts updateSignup": "edits an entry's details; asks the field lock (`fieldRefusal`)",
  "tournament.ts approveSignup": "admits a pending entry; asks the field lock (`fieldRefusal`)",
  "tournament.ts applyManualCount": "sets the field limit and who is waitlisted; asks the field lock (`refuseIfLocked(eventId, \"field\")`)",
  "tournament.ts reinstateWithdrawn": "puts a withdrawn entry back; asks the field lock (`fieldRefusal`)",
  // Refuses a finished event in its own words, naming Reopen (`isFinished(event.status)`), before any write.
  "committee-figure.ts correctRoundStrokes": "refuses a finished tournament itself: \"Results are released. Reopen…\"",
};

const dir = "src/app/actions";
const real = (): Record<string, string> =>
  Object.fromEntries(
    readdirSync(dir)
      .filter((n) => n.endsWith(".ts"))
      .map((n) => [n, readSource(`${dir}/${n}`)]),
  );

describe("every result writer asks the one completed-tournament check", () => {
  const writers = scoreWriters(real());

  it("CONTROL: the sweep finds the writers it is about, and a planted unguarded one is seen", () => {
    const names = writers.map((w) => `${w.file} ${w.name}`);
    for (const known of [
      "tournament.ts saveMatchHoles",
      "tournament.ts applyMatchResult",
      "tournament.ts clearMatch",
      "tournament.ts forfeitMatch",
      "tournament.ts saveTeamScorecard",
      "tournament.ts importScores",
      "play.ts savePlayMatchHoles",
      "play.ts savePlayMatchResult",
      "play.ts savePlayMatchCard",
      // Signing a card is an acceptance (cut-ready, cards-returned): the sink `certifyCard` is a write.
      "tournament.ts certifyScorecard",
      "play.ts certifyPlayCard",
      // The knockout, the sign-off and the disqualification (the data audit's items 4 and 5).
      "tournament.ts setBracketWinner",
      "tournament.ts setBracketResult",
      "tournament.ts recordTieResult",
      "tournament.ts approveBracketReport",
      "tournament.ts rejectBracketReport",
      "tournament.ts reportBracketResult",
      "knockout-results.ts undoTieResult",
      "knockout-results.ts recordWinnerWithoutAMatch",
      "knockout-results.ts takeBackWinnerWithoutAMatch",
      "tournament.ts disputeMatch",
      "tournament.ts confirmMatches",
      "tournament.ts reopenMatch",
      "tournament.ts approveScorecard",
      "tournament.ts approveRound",
      "tournament.ts reopenScorecard",
      "disqualify.ts disqualifyPlayer",
      "disqualify.ts reinstatePlayer",
      "tournament.ts setRoundHandicapOverride",
      "league.ts setPlayoffHoleWinner",
      // Where a match was played decides who won each hole of it (F5, 13 Dec 2026).
      "courses.ts setMatchCourse",
      "courses.ts nameMatchVenue",
      // A course's own card corrected: the matches played on the old one are worked again (H13-2, 18 Dec 2026).
      "courses.ts saveClubCourse",
      "courses.ts applySourceCard",
      // A round scored with no course is given the one it was played on, and its strokes and matches with it (19 Dec 2026).
      "courses.ts chooseCoursePlayed",
      // A side's frozen figure, re-worked by the committee through its one sink (F-1515-2).
      "teams.ts reworkSideAllowance",
      // Who won a play-off for first decides the title (ruling 1, 14 Dec 2026).
      "first-place.ts settleFirstPlace",
    ]) {
      expect(names, known).toContain(known);
    }
    const planted = scoreWriters({
      "zz.ts": "\nexport async function zzSave(id: string) {\n  await prisma.match.update({ where: { id }, data: { holes: \"[]\" } });\n}\n",
      "zz2.ts": "\nexport async function zzWin(id: string) {\n  await prisma.bracketWinner.deleteMany({ where: { id } });\n}\n",
      "zz3.ts": "\nexport async function zzDq(id: string) {\n  await prisma.player.update({ where: { id }, data: { status: \"disqualified\" } });\n}\n",
    });
    expect(planted.map((w) => w.name)).toEqual(["zzSave", "zzWin", "zzDq"]);
    for (const w of planted) expect(asksBeforeWriting(w.body), w.name).toBe(false);
    // A batch that answers which rows it wrote is a write like any other.
    expect(scoreWriters({ "zz4.ts": "\nexport async function zzSign(ids: string[]) {\n  await prisma.match.updateManyAndReturn({ where: { id: { in: ids } }, data: { scoreStatus: \"confirmed\" } });\n}\n" })).toHaveLength(1);
    // An ask AFTER the write has already changed the result.
    expect(asksBeforeWriting("zz() {\n await prisma.bracketWinner.deleteMany({});\n await refuseScoreWriteIfCompleted(e);\n}")).toBe(false);
    expect(asksBeforeWriting("zz() {\n await refuseScoreWriteIfCompleted(e);\n await prisma.bracketWinner.deleteMany({});\n}")).toBe(true);
  });

  it("each writer asks the check BEFORE its first write (directly or through the card sink), or is exempt for a stated fact", () => {
    const bare = writers.filter((w) => !asksBeforeWriting(w.body) && !(`${w.file} ${w.name}` in EXEMPT)).map((w) => `${w.file} ${w.name}`);
    expect(bare, "ask refuseScoreWriteIfCompleted(eventId, what) before the write, or name it in EXEMPT with the reason").toEqual([]);
  });

  it("an exemption is still a writer, and is not already covered (it cannot outlive its reason)", () => {
    const names = new Set(writers.map((w) => `${w.file} ${w.name}`));
    for (const key of Object.keys(EXEMPT)) {
      expect(names.has(key), `${key} is no longer a result writer: drop it from EXEMPT`).toBe(true);
      const w = writers.find((x) => `${x.file} ${x.name}` === key)!;
      expect(asksBeforeWriting(w.body), `${key} asks the check now: drop it from EXEMPT`).toBe(false);
    }
  });

  it("the exemptions that rest on another lock really ask it", () => {
    const body = (name: string) => writers.find((w) => w.name === name)!.body;
    expect(body("clearRoundScores")).toMatch(/refuseIfLocked\(eventId, "rounds"/);
    expect(body("setStageCourse")).toMatch(/roundRefusal\(eventId, stageId, \{ kind: "round-tees" \}\)[\s\S]*writeRoundVenue\(tx, /);
    // One save for a round: each part it holds is asked of the rounds rule, and a refusal is returned before the transaction opens.
    const whole = body("saveRound");
    for (const kind of ["format", "holes", "round-tees", "day"]) expect(whole, kind).toMatch(new RegExp(`no\\(\\{ kind: "${kind}"[\\s\\S]*if \\(refused\\) return \\{ ok: false, error: refused \\};[\\s\\S]*\\$transaction\\(`));
    expect(readSource("src/lib/services/match-played-at.ts").split("async function matchVenueRefusal(")[1].split(/\n\}\r?\n/)[0]).toMatch(/return refuseScoreWriteIfCompleted\(/);
    expect(body("correctRoundStrokes")).toMatch(/isFinished\(event\.status\)[\s\S]*Reopen the tournament/);
    for (const entry of ["updateSignup", "approveSignup", "reinstateWithdrawn"]) expect(body(entry), entry).toMatch(/fieldRefusal\(eventId/);
  });

  it("a corrected course card asks for EACH tournament before it works a match of it, and lists none that is completed", () => {
    const inside = (file: string, name: string) => readSource(file).split(`async function ${name}(`)[1].split(/\n\}\r?\n/)[0];
    const card = inside("src/lib/services/corrected-card.ts", "writeScoringCard");
    expect(card).toMatch(/for \(const round of rounds\) \{[\s\S]*if \(await refuseScoreWriteIfCompleted\(eventId, [^)]*\)\) \{[^}]*continue;\s*\}[\s\S]*workAgainOnTheNewCard\(/);
    expect(inside("src/lib/services/match-from-cards.ts", "scoredFromCardsOn")).toMatch(/refuseScoreWriteIfCompleted\(eventId\)[\s\S]*continue;[\s\S]*found\.push\(/);
  });

  it("a match moved to another course, or worked again on a corrected card, asks under the lock before it writes (M5, 20 Dec 2026)", () => {
    const src = readSource("src/lib/services/match-from-cards.ts").replace(/\r\n/g, "\n");
    for (const name of ["moveMatchTo", "workAgainOnTheNewCard"]) {
      const body = src.split(`async function ${name}(`)[1].split(/\n\}\n/)[0];
      const held = body.slice(body.indexOf("prisma.$transaction("));
      expect(held, name).toMatch(/await lockEventFirst\(tx, eventId\);\s*if \(await refuseScoreWriteIfCompleted\(eventId, "[^"]+", tx\)\) return [\s\S]*\btx\.match\.updateMany\(/);
      expect(body.slice(0, body.indexOf("prisma.$transaction(")), `${name} writes a match before it has asked`).not.toMatch(WRITES);
    }
    expect(src, "CONTROL: a match is written from its cards elsewhere too, so the sweep above reads the right file").toMatch(/prisma\.match\.updateMany\(/);
  });

  it("the course a scored round was played on asks for the question, and again under the lock before it writes", () => {
    const src = readSource("src/lib/services/round-course-put-right.ts");
    const inside = (name: string) => src.split(`async function ${name}(`)[1].split(/\n\}\r?\n/)[0];
    expect(inside("inTheWay")).toMatch(/const completed = db \? await refuseIfCompleted\(eventId, "rounds", [^)]*, db\) : await completionLockFor\(eventId, "rounds"\);\s*if \(completed\) return completedRefusal\(round\);/);
    expect(inside("planFor")).toMatch(/const shut = await inTheWay\(eventId, stageId, round\.round\);\s*if \(shut\) return no\(shut\);/);
    const press = inside("chooseTheCourseItWasPlayedOn");
    const asked = press.search(/const shut = await inTheWay\(eventId, stageId, label, tx\);\s*if \(shut\) return no\(shut\);/);
    expect(asked).toBeGreaterThan(press.indexOf("async (tx) => {"));
    expect(asked).toBeLessThan(press.search(WRITES));
    expect(press.slice(0, asked)).not.toMatch(WRITES);
  });

  it("the money LEDGER is not a result writer and never asks (Ajay, 19 Nov: settling up happens after the result is final)", () => {
    const files = real();
    for (const name of ["setPrizeWinner", "setContestWinners", "recordSettlement", "addExpense"]) {
      const body = Object.values(files).flatMap((src) => src.split(/\nexport async function /).slice(1)).find((p) => p.startsWith(`${name}(`));
      expect(body, `${name} exists`).toBeTruthy();
      expect(body!, `${name} must stay open after completion`).not.toMatch(/refuseScoreWriteIfCompleted\(/);
    }
  });
});
