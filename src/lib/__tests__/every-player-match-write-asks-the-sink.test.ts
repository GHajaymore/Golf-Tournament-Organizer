import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * EVERY PLAYER'S WRITE OF A MATCH OR ITS CARDS ASKS THE ONE SINK (B128, 27 Nov 2026).
 *
 * A closed round refused three callers and took every other player write of a match, because the close was added where
 * three screens were and not where every writer asks. `every-action-says-who-may-call-it.test.ts` holds WHO may call
 * an action, never WHEN. This holds the when: each exported action in `actions/play.ts` and `actions/tournament.ts`
 * that writes `match`, `matchScorecard` or `teamScorecard` either
 *
 *   - reaches the sink (`mayWriteMatch`, or `assertOwnMatch`, which asks it; or `roundClosedRefusal` for a card that has
 *     no match), where a CLOSED round and a SIGNED-OFF result are refused once, for all of them; or
 *   - is staff-only, by its own gate (`requireAdmin`, `requireStaff`, or a role check before the write); or
 *   - is named in `NOT_A_RESULT_WRITE` with the reason: a signature or a dispute is not a result.
 *
 * So a new match writer that skips the sink is red the day it lands. The sink itself must still hold the close and the
 * sign-off (the last block), because a writer that asks a sink with nothing in it is no better than one that skips it.
 */

const ASKS_THE_SINK = /\b(?:mayWriteMatch|assertOwnMatch|roundClosedRefusal)\s*\(/;
// Any client name: `prisma`, a transaction's `tx`, `db`, a callback's `t` ... a writer inside `$transaction` is a writer.
// A side card is written through services/match-side-card.ts, by `writeMatchSideCard` for a door and `fileMatchSideCard` for a results file, both
// through its one writer of the row, `putSideCard`: calling any of them is writing.
const WRITES =
  /\b[A-Za-z_$][\w$]*\.(?:match|matchScorecard|teamScorecard)\.(?:update|updateMany|updateManyAndReturn|upsert|create|createMany|delete|deleteMany)\b|\b(?:write|file)MatchSideCard\s*\(|\bputSideCard\s*\(|\bwriteTeamCard\s*\(/;
// A CALL to a staff gate, never a role comparison: `applyMatchResult` compares roles to let staff skip ONE check and is a
// player's door, so a comparison would excuse the very action this sweep is for (found by the mutation below).
const STAFF_ONLY = /\b(?:requireAdmin|requireStaff|requireAdminEvent|requireStaffEvent)\s*\(/;

/** Actions that write a match row without writing a RESULT, each with why. */
const NOT_A_RESULT_WRITE: Record<string, string> = {
  confirmPlayMatch: "a signature on a result that exists, not a result (attestation.audit.test.ts)",
  disputePlayMatch: "a dispute of a result that exists; the committee settles it",
  confirmMatches: "the committee's bulk sign-off; an organizer-only role check before the write",
  confirmMatch: "the committee's sign-off or a player's countersignature, keyed to the scoreline it saw",
  disputeMatch: "a dispute of a result that exists; the committee settles it",
};

/** The exported async functions of a source, name -> body. */
function actionsOf(source: string): Map<string, string> {
  const out = new Map<string, string>();
  const parts = source.replace(/\r\n/g, "\n").split(/\nexport async function /);
  for (const part of parts.slice(1)) {
    out.set(part.slice(0, part.indexOf("(")), part.split(/\n\}\n/)[0]);
  }
  return out;
}

/** The writers that neither ask the sink, nor are staff-only, nor are named as no result write. */
export function writersThatSkipTheSink(source: string, exempt: Record<string, string> = NOT_A_RESULT_WRITE): string[] {
  return [...actionsOf(source)]
    .filter(([name, body]) => WRITES.test(body) && !ASKS_THE_SINK.test(body) && !STAFF_ONLY.test(body) && !(name in exempt))
    .map(([name]) => name);
}

describe("every action that writes a match or its cards", () => {
  it("a match's venue: both doors ask `matchVenueRefusal`, which asks the sink for a player, before the write (F5)", () => {
    const src = readSource("src/app/actions/courses.ts").replace(/\r\n/g, "\n");
    const services = readSource("src/lib/services/match-played-at.ts").replace(/\r\n/g, "\n");
    expect(services.split("async function matchVenueRefusal(")[1].split("\n}\n")[0]).toMatch(/role === "player"[\s\S]*assertOwnMatch\(/);
    for (const door of ["setMatchCourse", "nameMatchVenue"]) {
      expect(actionsOf(src).get(door), door).toMatch(/await matchVenueRefusal\(session, match\)[\s\S]*return [^;]*matchPlayedAt\(/);
      expect(actionsOf(src).get(door), door).not.toMatch(WRITES);
    }
  });

  it("a match's venue: a player's round is asked about again where the match is written, since it may be closed meanwhile (20 Dec 2026)", () => {
    const inside = (file: string, name: string) => readSource(`src/lib/services/${file}`).replace(/\r\n/g, "\n").split(`async function ${name}(`)[1].split("\n}\n")[0];
    // Who is pressing is the session's to say: an author's id may be "" for a player too.
    expect(inside("match-played-at.ts", "putMatchAt")).toMatch(/moveMatchTo\([^;]*, session\.role === "player"\);/);
    expect(inside("match-from-cards.ts", "moveMatchTo")).toMatch(
      /lockEventFirst\(tx, eventId\)[\s\S]*if \(byAPlayer\) \{[^}]*tx\.stage\.findUnique\([\s\S]*closedAt\) return \{ ok: false, closed: true \};[\s\S]*tx\.match\.updateMany\([\s\S]*"closed" in wrote \? \{ ok: false, error: matchKeptClosed\(await roundCalled\(/,
    );
  });

  for (const file of ["src/app/actions/play.ts", "src/app/actions/tournament.ts"]) {
    it(`${file}: asks the sink, is staff-only, or is named as no result write`, () => {
      expect(writersThatSkipTheSink(readSource(file))).toEqual([]);
    });
  }

  it("CONTROL: a new match writer that skips the sink is caught, and one that asks it is not", () => {
    const skips = `
export async function keepMyWholeMatchAgain(matchId: string) {
  await prisma.match.update({ where: { id: matchId }, data: { holes: "[]" } });
}
`;
    expect(writersThatSkipTheSink(skips)).toEqual(["keepMyWholeMatchAgain"]);
    const asks = `
export async function keepMyWholeMatchAgain(matchId: string) {
  await assertOwnMatch(session, eventId, matchId);
  await prisma.match.update({ where: { id: matchId }, data: { holes: "[]" } });
}
`;
    expect(writersThatSkipTheSink(asks)).toEqual([]);
    const staff = `
export async function keepMyWholeMatchAgain(matchId: string) {
  await requireAdmin();
  await prisma.match.update({ where: { id: matchId }, data: { holes: "[]" } });
}
`;
    expect(writersThatSkipTheSink(staff)).toEqual([]);
  });

  it("CONTROL: a writer inside a transaction (tx.match.update, tx.match.upsert) that skips the sink is caught", () => {
    for (const call of ["update", "upsert", "updateMany"]) {
      const skipsInTx = `
export async function keepMyMatchInATransaction(matchId: string) {
  await prisma.$transaction(async (tx) => {
    await tx.match.${call}({ where: { id: matchId }, data: { holes: "[]" } });
  });
}
`;
      expect(writersThatSkipTheSink(skipsInTx), call).toEqual(["keepMyMatchInATransaction"]);
      const asksInTx = skipsInTx.replace("await prisma.$transaction", "await mayWriteMatch({});\n  await prisma.$transaction");
      expect(writersThatSkipTheSink(asksInTx), call).toEqual([]);
    }
    const cards = `
export async function saveCardsInTx() {
  await db.$transaction(async (t) => { await t.teamScorecard.create({ data: {} }); });
}
`;
    expect(writersThatSkipTheSink(cards)).toEqual(["saveCardsInTx"]);
    for (const writer of ["writeMatchSideCard", "fileMatchSideCard", "putSideCard"]) {
      const card = `
export async function keepMyCardBySomeOtherWay(card: SideCard) {
  await ${writer}(card);
}
`;
      expect(writersThatSkipTheSink(card), writer).toEqual(["keepMyCardBySomeOtherWay"]);
    }
  });

  it("CONTROL: the sweep reads the real files (it finds the writers it is meant to hold)", () => {
    const play = [...actionsOf(readSource("src/app/actions/play.ts"))].filter(([, b]) => WRITES.test(b)).map(([n]) => n);
    expect(play).toEqual(expect.arrayContaining(["savePlayMatchHoles", "savePlayMatchResult", "savePlayMatchCard"]));
    const tour = [...actionsOf(readSource("src/app/actions/tournament.ts"))].filter(([, b]) => WRITES.test(b)).map(([n]) => n);
    expect(tour).toEqual(expect.arrayContaining(["saveMatchHoles", "applyMatchResult", "clearMatch", "saveMatchScorecard", "saveTeamScorecard", "importScores"]));
  });
});

/**
 * AND EVERY ONE OF THEM ASKS WHICH DRAW IT IS FOR (n13, 23 Dec 2026; final design, section 6). A match drawn again in place
 * keeps its id, so an exported writer that finds the row and asks no more puts a score sent for the old pair on the new one.
 * Each asks the ONE verdict, `refuseIfDrawnAgain`, by itself or through one of the two that ask it for a door (`forThisDraw`,
 * `drawnAgainAtTheCode`), and those two are held to asking it. Held: every exported writer that asks the sink, and the desk's concession.
 */
const ALSO_WRITES = /\bwriteTappedHoles\s*\(/;
const THE_VERDICT = /\brefuseIfDrawnAgain\s*\(/;
const ASKS_THE_DRAW = /\b(?:refuseIfDrawnAgain|forThisDraw|drawnAgainAtTheCode)\s*\(/;
/** Exported writers that need not ask it, each with why. */
const NEVER_DRAWN_AGAIN: Record<string, string> = {
  saveTeamScorecard: "a match of sides is never drawn again in place (`redrawMatchSides` refuses one)",
};
/** The exported writers of a match's result that never ask which draw the press was for. */
export function writersThatSkipTheDraw(source: string): string[] {
  return [...actionsOf(source)]
    .filter(([name, body]) => (WRITES.test(body) || ALSO_WRITES.test(body)) && (ASKS_THE_SINK.test(body) || name === "forfeitMatch") && !ASKS_THE_DRAW.test(body) && !(name in NEVER_DRAWN_AGAIN))
    .map(([name]) => name);
}

describe("every exported writer of a match's result asks which draw it is for", () => {
  it("the two that ask it for a door each ask the one verdict", () => {
    for (const [file, name] of [["src/lib/services/drawn-again.ts", "forThisDraw"], ["src/app/actions/play.ts", "drawnAgainAtTheCode"]] as const) {
      const after = readSource(file).replace(/\r\n/g, "\n").split(`async function ${name}(`);
      expect(after, `${file} holds one ${name}`).toHaveLength(2);
      expect(after[1].split("\n}\n")[0], `${name} says yes to a door and never asks`).toMatch(THE_VERDICT);
    }
  });

  it("CONTROL: a writer that finds the match and asks no more is caught; one that asks is not; the desk's concession is held", () => {
    const door = (name: string, asks: string) => `
export async function ${name}(matchId: string) {
  await assertOwnMatch(session, eventId, matchId);
  ${asks}
  await writeTappedHoles({ matchId });
}
`;
    expect(writersThatSkipTheDraw(door("keepMyWholeMatchAgain", ""))).toEqual(["keepMyWholeMatchAgain"]);
    expect(writersThatSkipTheDraw(door("keepMyWholeMatchAgain", "const no = await refuseIfDrawnAgain({ eventId, row, actor, seen, sent });"))).toEqual([]);
    expect(writersThatSkipTheDraw(`
export async function forfeitMatch(matchId: string) {
  await requireStaff();
  await tx.match.updateMany({ where: { id: matchId }, data: { forfeitedBy } });
}
`)).toEqual(["forfeitMatch"]);
  });

  for (const [file, doors] of [
    ["src/app/actions/play.ts", ["savePlayMatchHoles", "savePlayMatchResult", "savePlayMatchCard"]],
    ["src/app/actions/tournament.ts", ["saveMatchHoles", "applyMatchResult", "forfeitMatch", "clearMatch", "saveMatchScorecard", "saveTeamScorecard"]],
  ] as const) {
    it(`${file}: each asks refuseIfDrawnAgain (RED on main: it does not exist)`, () => {
      const source = readSource(file);
      const met = [...actionsOf(source)].filter(([, b]) => WRITES.test(b) || ALSO_WRITES.test(b)).map(([n]) => n);
      expect(met, "CONTROL: the sweep does not meet the writers it is for").toEqual(expect.arrayContaining([...doors]));
      expect(writersThatSkipTheDraw(source), "a score sent for the old pair is written on whoever is drawn there now").toEqual([]);
    });
  }
});

describe("the sink holds the close and the sign-off", () => {
  const sink = readSource("src/lib/services/match-membership.ts");
  const body = sink.slice(sink.indexOf("export async function mayWriteMatch("), sink.indexOf("async function mayWriteMatchWho("));

  it("mayWriteMatch asks whether the round is closed, in the one sentence (roundClosedRefusal), before it says yes", () => {
    expect(body).toMatch(/roundClosedRefusal\(/);
    expect(body.indexOf("roundClosedRefusal(")).toBeGreaterThan(body.indexOf("mayWriteMatchWho("));
  });

  it("mayWriteMatch refuses a confirmed result, read fresh from the row", () => {
    expect(body).toMatch(/scoreStatus\s*===\s*"confirmed"/);
    expect(body).toMatch(/SIGNED_OFF_MATCH_REFUSAL/);
  });

  it("mayWriteMatch refuses a disputed result, and one that has confirmed itself, by the effective status", () => {
    expect(body).toMatch(/await settledRefusal\(/);
    const settled = sink.slice(sink.indexOf("async function settledRefusal("), sink.indexOf("async function mayWriteMatchWho("));
    expect(settled).toMatch(/effectiveScoreStatus\(row, allowsAutoConfirm\(/);
    expect(settled).toMatch(/DISPUTED_MATCH_REFUSAL/);
    expect(settled).toMatch(/SIGNED_OFF_MATCH_REFUSAL/);
    expect(settled, "a casual round is corrected at any time").toMatch(/!reviewsScores\(event\.shape\)/);
  });

  it("assertRoundOpen and the sink share ONE sentence (no second copy)", () => {
    const write = readSource("src/lib/services/scorecard-write.ts");
    expect(write.match(/has closed this round, so nothing was saved/g)?.length).toBe(1);
  });
});
