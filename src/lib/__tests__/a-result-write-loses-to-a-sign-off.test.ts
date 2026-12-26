import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * A PLAYER'S FINAL RESULT LOSES TO A SIGN-OFF THAT LANDED FIRST (Security SHOULD 2 on #1659, 9 Dec 2026).
 *
 * Both Final result doors a player reaches read the row before they write it: the round-code card
 * (`savePlayMatchResult`, through `mayWriteMatch`) and the player app and desk (`applyMatchResult`, through
 * `assertOwnMatch`). Each refuses a signed-off result at that read. A sign-off landing between the read and an
 * UNCONDITIONAL `match.update` was overwritten, and the result went back to pending with its signatures cleared.
 * `saveMatchHoles` closed the same gap with a conditional `updateMany`; these two now do the same:
 *
 *   - the write is `match.updateMany` whose `where` asks `scoreStatus: { not: "confirmed" }` (for a player, in
 *     `applyMatchResult`: staff may still record over a signed-off result, a committee's decision);
 *   - a write that changed nothing is answered with `SIGNED_OFF_MATCH_REFUSAL` — returned beside the
 *     press on the round-code card, thrown (and returned in words by `keepMyMatchResult`) in the app — so the player
 *     reads "This result has been signed off. An organizer has to reopen it before it can be changed." and nothing
 *     changes.
 *
 * Since 13 Dec 2026 the write is also conditional on the holes it was asked over, so a lost write may be another phone's
 * hole: that is put to the person (`landedMeanwhile`), and anything else is still the sign-off. Since 24 Dec 2026 it may be
 * a concession too, which is told by name (`a-concession-and-a-typed-result-meet.audit.test.ts`, on real rows).
 *
 * Read from source (comments stripped) because the race is between two requests and cannot be staged in a unit
 * test; the behaviour on a real row belongs to the audit config. The control is `saveMatchHoles`, which already held.
 */

function body(file: string, name: string): string {
  const src = readSource(file).replace(/\r\n/g, "\n");
  const at = src.indexOf(`export async function ${name}(`);
  expect(at, `${name} is in ${file}`).toBeGreaterThan(-1);
  return src.slice(at).split(/\n\}\n/)[0];
}

/** The result write after `finalResultWrite`, and what follows it. */
function resultWrite(fn: string): string {
  const after = fn.slice(fn.indexOf("finalResultWrite("));
  return after.slice(after.indexOf("prisma.match."));
}

describe("a player's Final result write is conditional on the result not being signed off", () => {
  it("savePlayMatchResult (round code): updateMany where not confirmed, and a lost write is refused in words", () => {
    const w = resultWrite(body("src/app/actions/play.ts", "savePlayMatchResult"));
    expect(w.startsWith("prisma.match.updateMany(")).toBe(true);
    expect(w.slice(0, w.indexOf("data:"))).toMatch(/scoreStatus:\s*\{\s*not:\s*"confirmed"\s*\}/);
    // One that lands is answered there. Of those that do not, only one that says its order, or that a press alone beat to it, is
    // judged again, and never over a sign-off.
    expect(w).toMatch(/if \(savedResult\.count > 0\) \{[^}]*markScoreDay\(/);
    expect(w).toMatch(/if \(now && now\.scoreStatus !== "confirmed" && \(page \|\| onlyAPressCame\(row, now\)\)\) \{[^}]*\}[^}]*row = now;\s*continue;\s*\}\s*return \(await landedMeanwhile\([^)]*\)\) \?\? \{ ok: false, error: SIGNED_OFF_MATCH_REFUSAL \};\s*\}\s*$/);
  });

  it("applyMatchResult (app and desk): updateMany where not confirmed for a player, and a lost write is refused", () => {
    const fn = body("src/app/actions/tournament.ts", "applyMatchResult");
    const w = resultWrite(fn);
    expect(w.startsWith("prisma.match.updateMany(")).toBe(true);
    expect(w.slice(0, w.indexOf("data:"))).toMatch(/player \? \{ scoreStatus:\s*\{\s*not:\s*"confirmed"\s*\} \}/);
    expect(fn).toMatch(/const player = session\.role === "player";/);
    expect(w).toMatch(/if \(savedResult\.count > 0\) \{[^}]*markScoreDay\(/);
    expect(w).toMatch(/if \(now && !\(player && now\.scoreStatus === "confirmed"\) && \(page \|\| onlyAPressCame\(row, now\)\)\) \{[^}]*\}[^}]*row = now;\s*continue;\s*\}\s*const meanwhile = await landedMeanwhile\([\s\S]{0,300}if \(meanwhile\) return meanwhile;\s*throw new ScoreRefused\(SIGNED_OFF_MATCH_REFUSAL\)/);
  });

  it("keepMyMatchResult returns that refusal in words rather than throwing it away", () => {
    const fn = body("src/app/actions/tournament.ts", "keepMyMatchResult");
    expect(fn).toMatch(/await applyMatchResult\(/);
    expect(fn).toMatch(/return \{ ok: false, error: err instanceof Error \? err\.message/);
  });

  it("the control: saveMatchHoles, which closed this gap first, still holds it and the check sees it", () => {
    const fn = body("src/app/actions/tournament.ts", "saveMatchHoles");
    expect(fn).toMatch(/prisma\.match\.updateMany\(/);
    // Since 19 Dec 2026 it asks for the whole row as it was read, its sign-off included (`asRead`), whoever sends it.
    // And for what was kept of the presses it was judged on (24 Dec 2026, domain/save-order.ts), whether or not it says its order.
    expect(fn).toMatch(/where: \{ id: matchId, eventId, \.\.\.asDrawn\(drawn\.seen, owner\), \.\.\.asRead\(owner\), sends: row\.sends \}/);
    expect(fn).toMatch(/throw new ScoreRefused\(SIGNED_OFF_MATCH_REFUSAL\)/);
  });
});
