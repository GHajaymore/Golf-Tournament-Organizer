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

const WRITES =
  /\b(prisma|tx|db)\.(match|matchScorecard|teamScorecard|scorecard)\.(upsert|create|createMany|update|updateMany|delete|deleteMany)\(|\bwriteScorecard\(/;
const ASKS = /\brefuseScoreWriteIfCompleted\(|\bwriteScorecard\(/;

/** Every exported action in a source text that writes the score tables, with its body. */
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

/** Writers that need no completion check, each with the fact that makes it so. */
const EXEMPT: Record<string, string> = {
  // Pairings and venues: set-up of the draw, which the draw / cup / sides locks ask. They write no stroke and no result.
  "courses.ts setEventCourses": "chooses courses; writes no score",
  "courses.ts setMatchCourse": "names a match's venue; writes no score",
  "courses.ts nameMatchVenue": "names a match's venue; writes no score",
  "cup.ts addCupMatch": "creates a pairing; asks the cup lock (`refuseIfCompleted`)",
  "cup.ts removeCupMatch": "removes a pairing; asks the cup lock (`refuseIfCompleted`)",
  "league.ts drawLeagueWeek": "creates pairings; asks the sides lock (`refuseIfCompleted`)",
  "match-setup.ts createMatch": "creates a pairing; asks the draw lock",
  "teams.ts generateTeamMatches": "creates pairings; asks the draw lock",
  "tournament.ts createSingleMatch": "creates a pairing; asks the draw lock",
  "tournament.ts createThirdPlaceMatch": "creates a pairing; asks the draw lock",
  // Sign-off: the status of a result, never its holes or strokes. Approving and reopening are the committee's, with their own locks.
  "play.ts confirmPlayMatch": "sets a match's sign-off status; changes no hole",
  "play.ts disputePlayMatch": "sets a match's dispute status; changes no hole",
  "play.ts disputePlayCard": "sets a card's dispute status; changes no stroke",
  "tournament.ts confirmMatch": "sets a match's sign-off status; changes no hole",
  "tournament.ts confirmMatches": "sets match sign-off statuses; changes no hole",
  "tournament.ts disputeMatch": "sets a match's dispute status; changes no hole",
  "tournament.ts reopenMatch": "reopens a signed-off result: the organizer's way back to editing",
  "tournament.ts disputeScorecard": "sets a card's dispute status; changes no stroke",
  "tournament.ts approveScorecard": "sets a card's approval status; changes no stroke",
  "tournament.ts approveRound": "sets approval statuses; changes no stroke",
  "tournament.ts reopenScorecard": "reopens an approved card: the organizer's way back to editing",
  // Already asks the rounds scope, in full (launched or completed): `refuseIfLocked(eventId, "rounds", …)`.
  "tournament.ts clearRoundScores": "asks the rounds lock, which a completed tournament holds",
};

const dir = "src/app/actions";
const real = (): Record<string, string> =>
  Object.fromEntries(
    readdirSync(dir)
      .filter((n) => n.endsWith(".ts"))
      .map((n) => [n, readSource(`${dir}/${n}`)]),
  );

describe("every score writer asks the one completed-tournament check", () => {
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
    ]) {
      expect(names, known).toContain(known);
    }
    const planted = scoreWriters({
      "zz.ts": "\nexport async function zzSave(id: string) {\n  await prisma.match.update({ where: { id }, data: { holes: \"[]\" } });\n}\n",
    });
    expect(planted.map((w) => w.name)).toEqual(["zzSave"]);
    expect(ASKS.test(planted[0].body)).toBe(false);
  });

  it("each writer asks the check (directly or through the card sink), or is exempt for a stated fact", () => {
    const bare = writers.filter((w) => !ASKS.test(w.body) && !(`${w.file} ${w.name}` in EXEMPT)).map((w) => `${w.file} ${w.name}`);
    expect(bare, "ask refuseScoreWriteIfCompleted(eventId) before the write, or name it in EXEMPT with the reason").toEqual([]);
  });

  it("an exemption is still a writer, and is not already covered (it cannot outlive its reason)", () => {
    const names = new Set(writers.map((w) => `${w.file} ${w.name}`));
    for (const key of Object.keys(EXEMPT)) {
      expect(names.has(key), `${key} is no longer a score writer: drop it from EXEMPT`).toBe(true);
      const w = writers.find((x) => `${x.file} ${x.name}` === key)!;
      expect(ASKS.test(w.body), `${key} asks the check now: drop it from EXEMPT`).toBe(false);
    }
  });

  it("the one exemption that rests on another lock really asks it", () => {
    const clear = writers.find((w) => w.name === "clearRoundScores")!;
    expect(clear.body).toMatch(/refuseIfLocked\(eventId, "rounds"/);
  });
});
