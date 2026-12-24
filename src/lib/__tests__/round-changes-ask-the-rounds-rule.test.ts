import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * EVERY ACTION THAT CHANGES A ROUND'S ALLOWANCE, BASIS, TEES, FORMAT,
 * EXISTENCE OR DAY ASKS THE ONE ROUNDS RULE (J12, state machine PR 7b;
 * `domain/round-change.ts`, its door `services/round-change.ts`) — before it
 * writes, and returns what it says. Not the setup lock: launch invalidates no
 * round setting, so these are judged by what they would invalidate.
 *
 * And the "recompute and log": each term change made after play goes through
 * `afterTermChange`, which reads the round again through the board's own
 * resolver and writes what moved in Recent changes. A tee change after play is
 * refused, never re-frozen (option C, 8 Nov). Pinned by name, so a door cannot go back to the lock, write
 * before it asks, or drop the log.
 */

const TEAMS = "src/app/actions/teams.ts";
const TOURNAMENT = "src/app/actions/tournament.ts";
const COURSES = "src/app/actions/courses.ts";

function body(file: string, name: string): string {
  const src = readSource(file);
  const at = src.indexOf(`export async function ${name}(`);
  expect(at, `${name} is not in ${file}`).toBeGreaterThan(-1);
  const next = src.indexOf("export ", at + 1);
  return src.slice(at, next === -1 ? undefined : next);
}

const FIRST_WRITE = /prisma\.\w+\.(create|createMany|update|updateMany|delete|deleteMany|upsert)\(/;
/** The same, or through a transaction's own client: a flight's tees are written under the tournament's lock (20 Dec 2026). */
const FIRST_WRITE_OR_LOCKED = /(?:prisma|tx)\.\w+\.(create|createMany|update|updateMany|delete|deleteMany|upsert)\(/;

/** A term of one round — allowance, split, basis: asked, refusal and question returned, then recomputed and logged after the write. */
const TERM_SITES: Record<string, string> = { setStageAllowance: TEAMS, setStageAllowanceWeights: TEAMS, setStageScoringBasis: TOURNAMENT };

/** A tee change that reaches every round. */
const FIELD_TEE_SITES: Record<string, string> = { setFlightTee: COURSES, setPlayerTee: COURSES };

describe("the rounds-and-format actions ask the rounds rule (J12, PR 7b)", () => {
  for (const [name, file] of Object.entries(TERM_SITES)) {
    it(`${name} asks the rule for "allowance", returns its refusal and its question, then recomputes and logs`, () => {
      const b = body(file, name);
      expect(b, `${name} still asks the setup lock`).not.toMatch(/refuseIfLocked\(/);
      expect(b).toMatch(/beforeTermChange\(eventId, stageId, \{ kind: "allowance" \}/);
      // Whatever the verdict is called (`gate`, or `term` where the archive's staff gate
      // already holds that name — #1093): its refusal and its question are returned, and its
      // `go` is what the log is given.
      const bound = /const (\w+) = await beforeTermChange\(/.exec(b);
      expect(bound, `${name} does not keep the rule's verdict`).not.toBeNull();
      const v = bound![1];
      expect(b).toMatch(new RegExp(`if \\("refused" in ${v}\\) return ${v}\\.refused;\\s*if \\("asked" in ${v}\\) return ${v}\\.asked;`));
      const asked = b.indexOf("beforeTermChange(");
      // The scoring of a round is written under the event's lock, beside the question its course card is asked (24 Dec 2026).
      const write = b.search(FIRST_WRITE_OR_LOCKED);
      expect(write, `${name} writes nothing`).toBeGreaterThan(-1);
      expect(asked, `${name} writes before it asks`).toBeLessThan(write);
      const after = b.lastIndexOf("afterTermChange(");
      expect(after, `${name} does not recompute and log`).toBeGreaterThan(write);
      expect(b.slice(after)).toMatch(new RegExp(`afterTermChange\\(eventId, ${v}\\.go, \`[^\`]*\`\\);`));
    });
  }

  /**
   * A TEE OR COURSE CHANGE AFTER PLAY IS REFUSED, NEVER RE-FROZEN (option C, 8
   * Nov): no tee action asks a question, re-freezes or logs a recompute; each
   * asks the rule before it writes and returns its refusal.
   */
  it("setStageCourse asks the rule's round-tees before it writes, and returns the refusal — no question, no re-freeze", () => {
    const b = body(COURSES, "setStageCourse");
    expect(b).toMatch(/const refused = changed \? await roundRefusal\(eventId, stageId, \{ kind: "round-tees" \}\) : null;\s*if \(refused\) return \{ ok: false, error: refused \};/);
    // Its write is the one both doors to a round's venue share (`writeRoundVenue`), and it writes nothing of its own.
    expect(b.search(FIRST_WRITE)).toBe(-1);
    expect(b.indexOf("writeRoundVenue(tx, ")).toBeGreaterThan(b.indexOf("roundRefusal("));
    expect(b).not.toMatch(/afterTermChange|beforeTermChange|needsConfirm: true/);
  });

  /**
   * THE TOURNAMENT'S TEES ask the rule of every round they still reach (N6f, the Golf Product Lead, 22 Dec): the rounds that keep
   * their own set, or whose set does not move, are excused (`roundsThatKeepTheirTees`), and are found BEFORE the rule is asked.
   */
  it("setEventDefaultTee asks the rule across every round it still reaches before it writes, and re-freezes nothing", () => {
    const b = body(COURSES, "setEventDefaultTee");
    expect(b).toMatch(/const \{ keeps, excused, said, noSet, rounds: roundsRead \} = await roundsThatKeepTheirTees\(eventId, teeId\);/);
    // Where the tournament keeps no set ("Keeps no set", 23 Dec) the set goes on the rounds at its course: that write is after the rule too.
    expect(b.indexOf("acrossRoundsRefusal(")).toBeLessThan(b.indexOf("putTheSetOnItsRounds("));
    expect(b).toMatch(
      /const refused =\s*\(was\?\.defaultTeeId \?\? null\) !== \(teeId \?\? null\) \? await acrossRoundsRefusal\(eventId, \{ kind: "field-tees" \}, excused\) : null;\s*if \(refused\) return \{ ok: false, error: refused \};/,
    );
    expect(b.indexOf("roundsThatKeepTheirTees(")).toBeLessThan(b.indexOf("acrossRoundsRefusal("));
    // Its writes are made on its own transaction, the Event locked first (F-R6, 23 Dec 2026): the ask comes before every one of them.
    const write = b.search(FIRST_WRITE_OR_LOCKED);
    expect(write, "setEventDefaultTee writes nothing").toBeGreaterThan(-1);
    expect(b.indexOf("acrossRoundsRefusal(")).toBeLessThan(write);
    expect(b).not.toMatch(/afterTermChange|force/);
  });

  /**
   * ASKED AGAIN BEHIND THE EVENT LOCK (F-R6, 23 Dec 2026): a first card (or a side's) that lands between the ask outside and the write
   * would be written over, the round frozen off the set it had. So each door that moves the tees of every round asks the rule outside,
   * then takes `lockEventFirst` on its transaction, asks `acrossRoundsRefusalUnderLock` on that same `tx` — the same question, under
   * the same condition, the same rounds excused — returns its refusal, and only then writes. Real rows:
   * `a-tee-press-and-a-first-card-meet.audit.test.ts`. Read to the next `\nexport `: settings.ts says "export" inside a comment.
   */
  const wholeBody = (file: string, name: string): string => {
    const src = readSource(file);
    const at = src.indexOf(`export async function ${name}(`);
    expect(at, `${name} is not in ${file}`).toBeGreaterThan(-1);
    const next = src.indexOf("\nexport ", at + 1);
    return src.slice(at, next === -1 ? undefined : next);
  };
  const OUTSIDE = /const refused =\s*(\([^)]+\?\? null\) !== \(teeId \?\? null\)) \? await acrossRoundsRefusal\(eventId, \{ kind: "field-tees" \}(, excused)?\) : null;/;
  const UNDER =
    /const frozen = (\([^)]+\?\? null\) !== \(teeId \?\? null\)) \? await acrossRoundsRefusalUnderLock\(tx, eventId, \{ kind: "field-tees" \}(, excused)?\) : null;\s*if \(frozen\) return \{ ok: false, error: frozen \};/;
  for (const name of ["setEventDefaultTee", ...Object.keys(FIELD_TEE_SITES)]) {
    it(`${name} asks the rule again behind the Event lock, on its transaction, before it writes`, () => {
      const b = wholeBody(COURSES, name);
      const outside = OUTSIDE.exec(b);
      const under = UNDER.exec(b);
      expect(outside, `${name} no longer asks outside the lock`).not.toBeNull();
      expect(under, `${name} does not ask again behind the lock, or drops its refusal`).not.toBeNull();
      expect(under![1], "asked under another condition behind the lock").toBe(outside![1]);
      expect(under![2] ?? "", "other rounds excused behind the lock").toBe(outside![2] ?? "");
      if (name === "setEventDefaultTee") expect(under![2], "the rounds that keep their own set are excused behind the lock too").toBe(", excused");
      const opens = b.indexOf("prisma.$transaction(");
      const lock = b.indexOf("await lockEventFirst(tx, eventId);");
      const write = b.search(FIRST_WRITE_OR_LOCKED);
      expect(opens, `${name} opens no transaction`).toBeGreaterThan(-1);
      expect(write, `${name} writes nothing`).toBeGreaterThan(-1);
      expect(outside!.index, "asked outside before the transaction opens").toBeLessThan(opens);
      expect(opens).toBeLessThan(lock);
      expect(lock, "asked again before the lock is taken").toBeLessThan(under!.index);
      expect(under!.index, "written before it is asked again").toBeLessThan(write);
      if (name === "setEventDefaultTee") expect(under!.index).toBeLessThan(b.indexOf("putTheSetOnItsRounds(tx, "));
    });
  }

  it("saveTournamentSettings asks a change of tee policy again behind the Event lock, and returns what it says", () => {
    const b = wholeBody("src/app/actions/settings.ts", "saveTournamentSettings");
    const outside = /const teeRefusal = (next\.teePolicy !== cleanSettings\(event\)\.teePolicy) \? await acrossRoundsRefusal\(eventId, \{ kind: "field-tees" \}\) : null;\s*if \(teeRefusal\) return \{ ok: false, error: teeRefusal \};/.exec(b);
    const moves = /const policyMoves = ([^;]+);/.exec(b);
    expect(outside, "the policy is no longer asked outside the lock").not.toBeNull();
    expect(moves?.[1], "asked under another condition behind the lock").toBe(outside![1]);
    const under =
      /changeWithinLimit\(eventId, \{ attendanceMode: next\.attendanceMode \}, async \(tx\)[^=]*=> \{\s*if \(policyMoves\) \{\s*await lockEventFirst\(tx, eventId\);\s*const frozen = await acrossRoundsRefusalUnderLock\(tx, eventId, \{ kind: "field-tees" \}\);\s*if \(frozen\) return frozen;\s*\}\s*const wrote = await tx\.event\.updateMany\(\{ where: \{ id: eventId, \.\.\.guarded \}, data: sent \}\);\s*if \(wrote\.count === 0\) throw new Error\(SEEN_MOVED\);/.exec(
        b,
      );
    expect(under, "the write does not lock and ask again before it writes, or is not guarded by what the press saw").not.toBeNull();
    expect(outside!.index).toBeLessThan(under!.index);
    expect(b.search(FIRST_WRITE_OR_LOCKED), "written before it is asked again").toBeGreaterThan(under!.index);
    // What the transaction refused is said, never dropped as a Saved.
    expect(b).toMatch(/if \(!saved\.ok\) return \{ ok: false, error: saved\.error \};\s*if \(saved\.value\) return \{ ok: false, error: saved\.value \};/);
  });

  for (const [name, file] of Object.entries(FIELD_TEE_SITES)) {
    it(`${name} asks the rule across every round before it writes, and re-freezes nothing`, () => {
      const b = body(file, name);
      expect(b).toMatch(/const refused = \([^)]+\?\? null\) !== \(teeId \?\? null\) \? await acrossRoundsRefusal\(eventId, \{ kind: "field-tees" \}\) : null;\s*if \(refused\) return \{ ok: false, error: refused \};/);
      expect(b.indexOf("acrossRoundsRefusal(")).toBeLessThan(b.search(FIRST_WRITE_OR_LOCKED));
      expect(b).not.toMatch(/afterTermChange|force/);
    });
  }

  it("setStageFormat asks the rule with the format it would become, before it writes, and says the re-draw", () => {
    const b = body(TOURNAMENT, "setStageFormat");
    expect(b).not.toMatch(/refuseIfLocked\(|needsConfirm: true/);
    expect(b).toMatch(/const judged = await roundVerdictFor\(eventId, stageId, \{ kind: "format", to: format \}\);/);
    expect(b).toMatch(/if \(!judged\.verdict\.ok\) return \{ ok: false as const, error: judged\.verdict\.says \};/);
    expect(b.indexOf("roundVerdictFor(")).toBeLessThan(b.search(FIRST_WRITE_OR_LOCKED));
    expect(b).toMatch(/judged\.verdict\.warn === "redraw" \? redrawWords\(/);
  });

  it("removeStage asks the rule before it counts or purges, refuses in words, and asks first after the draw", () => {
    const b = body(TOURNAMENT, "removeStage");
    expect(b).not.toMatch(/refuseIfLocked\(/);
    expect(b).toMatch(/const judged = await roundVerdictFor\(eventId, stageId, \{ kind: "delete" \}\);/);
    expect(b).toMatch(/if \(!judged\.verdict\.ok\) return \{ ok: false as const, needsConfirm: false as const, refused: judged\.verdict\.says \};/);
    expect(b.indexOf("roundVerdictFor(")).toBeLessThan(b.indexOf("purgeRound("));
    expect(b).toMatch(/if \(!force && \(cards > 0 \|\| stakes > 0 \|\| records > 0 \|\| drawn\)\)/);
  });

  it("a round's day and deadline, and dating every round, ask the rule's 'day' (refused once completed)", () => {
    const played = body(TOURNAMENT, "setStagePlayedOn");
    expect(played).toMatch(/roundVerdictFor\(eventId, stageId, \{ kind: "day" \}\)/);
    // Its one write is inside the transaction that asks the plan's limit of the move (ruling 15, 14 Dec 2026).
    expect(played).not.toMatch(FIRST_WRITE);
    expect(played).toContain("tx.stage.updateMany(");
    expect(played.indexOf("roundVerdictFor(")).toBeLessThan(played.indexOf("tx.stage.updateMany("));
    // Said beside the save once scores exist (J39/J40 PR 2 joins the notices-off line to it).
    expect(played).toMatch(/judged\.verdict\.warn === "schedules" \? SCHEDULES_WORDS/);
    expect(played).toMatch(/return said \? \{ ok: true, said \}/);
    const due = body(TOURNAMENT, "setStageDeadline");
    expect(due).toMatch(/roundRefusal\(eventId, stageId, \{ kind: "day" \}\)/);
    expect(due.indexOf("roundRefusal(")).toBeLessThan(due.search(FIRST_WRITE));
    const season = body(TOURNAMENT, "dateUndatedRounds");
    expect(season).toMatch(/acrossRoundsRefusal\(eventId, \{ kind: "day" \}\)/);
    expect(season.indexOf("acrossRoundsRefusal(")).toBeLessThan(season.search(FIRST_WRITE));
  });

  it("the recompute reads the round through the board's own resolver, and nothing anywhere thaws a frozen round", () => {
    const door = readSource("src/lib/services/round-change.ts");
    // One resolver for "what each player plays off": the round's handicap list, frozen first.
    expect(door).toMatch(/await freezeRoundHandicaps\(eventId, stageId\);\s*const views = await roundHandicapsFor\(eventId, stageId\);/);
    // No second copy of the arithmetic in the door.
    expect(door).not.toMatch(/courseHandicapExact|playingHandicapFrom|roundPlayingHandicap\(|wholeStrokes\(/);
    // Option C (8 Nov): no re-freeze from today's index — neither the door nor the tee actions write `frozen: null`
    // (clearing scores still thaws a round, in tournament.ts, as it always has).
    for (const file of ["src/lib/services/round-change.ts", COURSES]) {
      expect(readSource(file), `${file} thaws a frozen round`).not.toMatch(/frozen:\s*null|refreeze/i);
    }
    // And the line goes in Recent changes, under Rounds.
    expect(door).toMatch(/logAudit\(eventId, "round\.recomputed", recomputedLine\(/);
    expect(readSource("src/lib/domain/change-kind.ts")).toMatch(/"round\.recomputed", "round\.format"/);
  });

  it("a round's holes ask the rule's 'holes' (format-like, 8 Nov) before they write, and only when they change", () => {
    const b = body(TOURNAMENT, "setStageHoles");
    expect(b).not.toMatch(/refuseIfLocked\(|needsConfirm: true/);
    expect(b).toMatch(/if \(holesPlayed\(current\.holes\) !== value\) \{\s*const refused = await roundRefusal\(eventId, stageId, \{ kind: "holes" \}\);\s*if \(refused\) return \{ ok: false as const, error: refused \};/);
    expect(b.indexOf("roundRefusal(")).toBeLessThan(b.search(FIRST_WRITE));
  });

  it("the rounds a cut was made out of are the one answer's, read by the door and the screen alike", () => {
    expect(readSource("src/lib/domain/cut-ready.ts")).toMatch(/export function cutsMadeAfter\([\s\S]{0,400}cutHasBeenMade\(stages, /);
    expect(readSource("src/lib/services/round-change.ts")).toMatch(/cutsMade: cutsMadeAfter\(stages\)/);
  });

  it("CONTROL: the body reader sees a lock-asking action as one", () => {
    expect(body(TOURNAMENT, "setStageCarry")).toMatch(/refuseIfLocked\(eventId, "rounds"/);
  });
});
