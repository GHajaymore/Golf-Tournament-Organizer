import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * P2-R6..R12: EVERY DOOR THAT SAVES A CASUAL ROUND'S SCORE COUNTS AS "A SCORE" (Golf Product Lead, 22 Dec 2026,
 * question 2: "the builder adds one P2-R row per door that can reach a casual round, or names why it cannot").
 *
 * The day runs from the later of set-up and the last score that reached the club (`scoreReachedTheRound`,
 * `services/casual-day.ts`, whose own behaviour against real rows is `a-score-buys-a-casual-round-its-day.audit.test.ts`).
 * P2-R1..R5 press `saveScorecards` and `saveMatchHoles`. The other doors are asserted here, one row each, as source:
 * each asks for the day before it writes, through the one gate the console's score entry shares
 * (`requireScoreEntry`), or, where a door does not pass that gate, by calling it itself. A door that forgot is a round
 * deleted under a player who was scoring it through that door.
 */

const tournament = readSource("src/app/actions/tournament.ts");
const play = readSource("src/app/actions/play.ts");

/** One function's body: from its declaration to the next top-level declaration. */
function bodyOf(src: string, declaration: string): string {
  const at = src.indexOf(declaration);
  expect(at, `${declaration} is not in the file any more`).toBeGreaterThan(-1);
  const next = src.slice(at + declaration.length).search(/\n(?:export )?(?:async )?function |\nexport const /);
  return next === -1 ? src.slice(at) : src.slice(at, at + declaration.length + next);
}

describe("every door that saves a casual round's score buys the round its day", () => {
  it("the console's one gate asks for the day before it answers (every door through requireScoreEntry)", () => {
    const gate = bodyOf(tournament, "async function requireScoreEntry(");
    const bump = gate.indexOf("await scoreReachedTheRound(event.id, new Date());");
    expect(bump, "requireScoreEntry no longer buys a casual round its day").toBeGreaterThan(-1);
    expect(gate.slice(0, bump), "only a casual round is asked about (a tournament has no expiry)").toMatch(/if \(event\.expiresAt\) $/);
  });

  // P2-R6, R7, R8: the console's other casual-score doors pass the gate.
  for (const door of ["saveTeamScorecards", "saveMatchScorecard", "applyMatchResult"]) {
    it(`${door} passes the gate that buys the day`, () => {
      expect(bodyOf(tournament, `export async function ${door}(`)).toMatch(/await requireScoreEntry(?:ForStage)?\(/);
    });
  }

  // P2-R9: CSV import does not pass the score-entry gate (it is the organizer's), so it asks itself.
  for (const door of ["importScores", "importTeamScores"]) {
    it(`${door} (CSV import) buys the day itself`, () => {
      expect(bodyOf(tournament, `export async function ${door}(`)).toContain("await scoreReachedTheRound(eventId, new Date());");
    });
  }

  // P2-R10, R11, R12, R13: the round code's doors do not pass the console's gate, so each asks, once it has said yes.
  for (const door of ["savePlayCard", "savePlayMatchHoles", "savePlayMatchResult", "savePlayMatchCard"]) {
    it(`${door} (round code) buys the day once the press is allowed`, () => {
      const body = bodyOf(play, `export async function ${door}(`);
      const gate = body.indexOf("if (refused) return { ok: false, error: refused };");
      const bump = body.indexOf("await scoreReachedTheRound(session.eventId, new Date());");
      expect(bump, `${door} no longer buys the round its day`).toBeGreaterThan(-1);
      expect(gate, `${door}: the day is bought before the press is allowed`).toBeGreaterThan(-1);
      expect(bump).toBeGreaterThan(gate);
    });
  }

  it("CONTROL: the body reader stops at the next function", () => {
    const src = "export async function a() {\n  one();\n}\nexport async function b() {\n  two();\n}\n";
    expect(bodyOf(src, "export async function a(")).not.toContain("two()");
  });
});
