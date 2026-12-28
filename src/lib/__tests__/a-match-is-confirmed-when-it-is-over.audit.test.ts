import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { asListed, asShown } from "./as-shown";
import { PrismaClient } from "@prisma/client";
import type { HoleResult } from "@/lib/domain";
import { BOTH_ABSENT } from "@/lib/domain/absent-pair";
import { CHANGING_TAKES_THE_CONFIRMATION_OFF, CONFIRMATION_OFF_ACTION } from "@/lib/domain/confirmation-seen";
import { NOT_FINISHED_TO_CONFIRM, NOT_FINISHED_TO_CONFIRM_AT_THE_DESK } from "@/lib/domain/match-started-from";

/**
 * A MATCH IS CONFIRMED WHEN IT IS OVER, AND A CONFIRMATION IS NOT TAKEN OFF UNASKED (Golf Product Lead, 27 Dec 2026).
 *
 * The ruling's acceptance list for the change, each line on real rows and through the doors a person presses:
 *
 *   1. a live match, 2 up after 11: Confirm at the desk is refused in the ruling's words, and so is a player signing; in a
 *      bulk approval the finished match beside it is approved and this one is named; the 12th hole then goes in;
 *   2. 4&3 with three blank holes, a conceded match, neither side came, all square after 18: each confirms;
 *   3. desk 1 draws the match, desk 2 confirms it, desk 1 gives hole 7: nothing is written, the answer names who and the
 *      result and the hole; Keep is the same row; Change it writes the hole, pending, with one line on the record. The same
 *      for a Final result;
 *   4. a desk whose page shows Confirmed gives a hole: no question, pending, one line on the record.
 *
 * And the CONTROL: a door that says nothing of confirmations (a page drawn before this, `keepMyMatchResult`) writes as before.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-match-is-confirmed-when-it-is-over.audit.test.ts
 */

const prisma = new PrismaClient();
const MARK = "zz-confirm-over";

let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveMatchHoles, applyMatchResult, confirmMatch, confirmMatches } = await import("@/app/actions/tournament");

const ids = { event: "", match: "", other: "", a: "", b: "" };
const names = { a: `${MARK} Ailsa`, b: `${MARK} Bram` };
/** Read from the round the fixture made, never assumed. */
let roundHoles = 0;

async function cleanup() {
  const clubs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

const DAN = `${MARK} Dan`;
const CAT = `${MARK} Cat`;
const atTheDesk = (name: string) => {
  session = { eventId: ids.event, email: `${MARK}-desk@example.invalid`, viewRole: "admin", name, role: "admin", userId: "", accountId: "" };
};
/** An assistant at the desk: asked the same, and may answer the same (the ruling). */
const EVE = `${MARK} Eve`;
const asAnAssistant = () => {
  session = { eventId: ids.event, email: `${MARK}-assistant@example.invalid`, viewRole: "assistant", name: EVE, role: "assistant", userId: "", accountId: "" };
};
const asThePlayer = () => {
  session = { eventId: ids.event, email: `${MARK}-0@example.invalid`, viewRole: "player", name: names.a, role: "player", userId: "", accountId: "" };
};

const of = (n: number, h: HoleResult): HoleResult[] => new Array<HoleResult>(n).fill(h);
/** A card of the round's length with the first holes set, in order. */
const card = (...first: HoleResult[]): HoleResult[] => first.concat(of(roundHoles, null)).slice(0, roundHoles);
/** A wins 1 to 4 and the next eleven are halved: 4 up after 15 with 3 left. */
const fourAndThree = () => card(...of(4, "A"), ...of(11, "H"));
/** A wins 1 and 2 and the next nine are halved: 2 up after 11 with 7 left. */
const twoUpAfterEleven = () => card("A", "A", ...of(9, "H"));

const put = (id: string, holes: HoleResult[], more: Record<string, string> = {}) =>
  prisma.match.update({
    where: { id },
    data: { holes: JSON.stringify(holes), resultOnly: "", under: "", forfeitedBy: "", absentSide: "", scoredAt: new Date(), scoreStatus: "pending", confirmedById: null, confirmedBy: "", attestedBy: "[]", ...more },
  });
const stored = async (id = ids.match) => {
  const m = await prisma.match.findUniqueOrThrow({ where: { id } });
  return { holes: JSON.parse(m.holes) as HoleResult[], status: m.scoreStatus, confirmedBy: m.confirmedBy };
};
const onTheRecord = async () =>
  (await prisma.auditLog.findMany({ where: { eventId: ids.event, action: CONFIRMATION_OFF_ACTION }, orderBy: { createdAt: "asc" } })).map((l) => ({ actor: l.actor, detail: l.detail, matchId: l.matchId }));

/** A save of holes as Score entry sends it: what it started from, and LAST the confirmation its page has shown. */
const tap = (holes: HoleResult[], from: HoleResult[], says?: unknown) => saveMatchHoles(ids.match, holes, [from], undefined, undefined, undefined, undefined, says);
/** A Final result as Score entry sends it, the same. */
const result = (winner: "A" | "B" | "H", margin: string, from: HoleResult[], says?: unknown) =>
  applyMatchResult(ids.match, winner, margin, null, [from], undefined, undefined, false, undefined, says);

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} matchplay`,
      status: "live",
      format: "match",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-${process.pid}`,
      scoreApproval: "players",
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  ids.event = event.id;
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${MARK} flight`, position: 0 } });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 18 },
  });
  roundHoles = stage.holes;
  const players = [];
  for (const [i, name] of [names.a, names.b, `${MARK} Cora`, `${MARK} Dev`].entries()) {
    players.push(
      await prisma.player.create({
        data: { eventId: event.id, groupId: group.id, name, email: `${MARK}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
      }),
    );
  }
  ids.a = players[0].id;
  ids.b = players[1].id;
  const blank = JSON.stringify(of(roundHoles, null));
  ids.match = (await prisma.match.create({ data: { eventId: event.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: players[0].id, playerBId: players[1].id, holes: blank } })).id;
  ids.other = (await prisma.match.create({ data: { eventId: event.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: players[2].id, playerBId: players[3].id, holes: blank } })).id;
}, 120_000);

beforeEach(async () => {
  await put(ids.match, card());
  await put(ids.other, card());
  await prisma.auditLog.deleteMany({ where: { eventId: ids.event } });
  atTheDesk(DAN);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("1. a match still being played has no result to confirm", () => {
  it("the fixture is the ruling's: eighteen holes, 2 up after 11", () => {
    expect(roundHoles).toBe(18);
    expect(twoUpAfterEleven().filter((h) => h !== null)).toHaveLength(11);
  });

  it("Confirm at the desk is refused with the way out, and the 12th hole then goes in", async () => {
    await put(ids.match, twoUpAfterEleven());
    expect(await confirmMatch(ids.match, await asShown(ids.match))).toEqual({ ok: false, error: NOT_FINISHED_TO_CONFIRM_AT_THE_DESK });
    expect((await stored()).status, "nothing was signed").toBe("pending");
    // The match goes on: the next hole is taken, which a signed-off match would have refused from either phone.
    const twelve = twoUpAfterEleven();
    twelve[11] = "B";
    expect(await tap(twelve, twoUpAfterEleven(), "none")).toMatchObject({ ok: true });
    expect((await stored()).holes[11]).toBe("B");
  });

  it("a player signing is refused in the first sentence, and nothing is signed", async () => {
    await put(ids.match, twoUpAfterEleven(), { enteredById: ids.b, enteredBy: names.b });
    asThePlayer();
    expect(await confirmMatch(ids.match, await asShown(ids.match))).toEqual({ ok: false, error: NOT_FINISHED_TO_CONFIRM });
    expect((await stored()).status).toBe("pending");
    // CONTROL: the same player, the same match once it is over, is not told that.
    await put(ids.match, fourAndThree(), { enteredById: ids.b, enteredBy: names.b });
    const over = await confirmMatch(ids.match, await asShown(ids.match));
    expect(over.ok ? "" : over.error).not.toContain(NOT_FINISHED_TO_CONFIRM);
  });

  it("an untouched match is refused too, at the desk and for a player", async () => {
    expect(await confirmMatch(ids.match, await asShown(ids.match))).toEqual({ ok: false, error: NOT_FINISHED_TO_CONFIRM_AT_THE_DESK });
    asThePlayer();
    expect(await confirmMatch(ids.match, await asShown(ids.match))).toEqual({ ok: false, error: NOT_FINISHED_TO_CONFIRM });
    expect((await stored()).status).toBe("pending");
  });

  it("in bulk the finished match is approved, and the one being played is left out and named", async () => {
    await put(ids.match, twoUpAfterEleven());
    await put(ids.other, fourAndThree());
    const answer = await confirmMatches(await asListed(ids.match, ids.other));
    expect(answer).toMatchObject({ ok: true, confirmed: 1, approved: [ids.other] });
    expect(answer.left).toEqual([{ id: ids.match, is: "not-finished", standing: null }]);
    expect((await stored(ids.other)).status).toBe("confirmed");
    expect((await stored(ids.match)).status).toBe("pending");
  });
});

describe("2. every match that has a result confirms", () => {
  const confirmsAtTheDesk = async () => {
    expect(await confirmMatch(ids.match, await asShown(ids.match))).toMatchObject({ ok: true, status: "confirmed" });
    expect(await stored()).toMatchObject({ status: "confirmed", confirmedBy: DAN });
  };

  it("4&3, and its three unplayed holes stay blank", async () => {
    await put(ids.match, fourAndThree());
    await confirmsAtTheDesk();
    expect((await stored()).holes.slice(15)).toEqual([null, null, null]);
  });

  it("a match conceded two down after eleven", async () => {
    await put(ids.match, twoUpAfterEleven(), { forfeitedBy: ids.b });
    await confirmsAtTheDesk();
  });

  it("a walkover: nothing on the card, and the side that did not come has lost", async () => {
    await put(ids.match, card(), { forfeitedBy: ids.a });
    await confirmsAtTheDesk();
  });

  it("neither side came, recorded as such", async () => {
    await put(ids.match, card(), { absentSide: BOTH_ABSENT });
    await confirmsAtTheDesk();
  });

  it("all square after the last hole", async () => {
    await put(ids.match, of(roundHoles, "H"));
    await confirmsAtTheDesk();
  });

  it("in bulk, all of them at once", async () => {
    await put(ids.match, twoUpAfterEleven(), { forfeitedBy: ids.b });
    await put(ids.other, of(roundHoles, "H"));
    expect(await confirmMatches(await asListed(ids.match, ids.other))).toMatchObject({ ok: true, confirmed: 2, left: [] });
  });
});

describe("3. desk 1 drew the match, desk 2 confirmed it, desk 1 changes it", () => {
  /** Desk 1 (Dan) has the 4&3 on screen, pending; desk 2 (Cat) confirms it; the session is Dan's again. */
  const confirmedElsewhere = async () => {
    await put(ids.match, fourAndThree());
    atTheDesk(CAT);
    expect(await confirmMatch(ids.match, await asShown(ids.match))).toMatchObject({ ok: true });
    atTheDesk(DAN);
    expect(await stored(), "CONTROL: Cat's confirmation is on").toMatchObject({ status: "confirmed", confirmedBy: CAT });
  };
  /** Hole 7, halved on the confirmed card, given to B. */
  const hole7ToB = () => {
    const next = fourAndThree();
    next[6] = "B";
    return next;
  };
  const first = `This match was confirmed by ${CAT} after you opened it. The result: ${names.a} won 4&3. Nothing was saved.`;

  it("a hole: nothing is written, the confirmation stays on, and the answer names who, the result and the hole", async () => {
    await confirmedElsewhere();
    const answer = await tap(hole7ToB(), fourAndThree(), "none");
    expect(answer).toMatchObject({
      ok: false,
      error: first,
      confirmed: {
        by: CAT,
        seen: { card: fourAndThree(), forfeitedBy: "" },
        said: [first, `Hole 7. Confirmed: Halved. Entered here: ${names.b} won.`, CHANGING_TAKES_THE_CONFIRMATION_OFF],
      },
    });
    expect(await stored(), "the club still holds the old hole, and Confirmed").toEqual({ holes: fourAndThree(), status: "confirmed", confirmedBy: CAT });
    expect(await onTheRecord(), "nothing changed, so nothing is recorded").toEqual([]);
  });

  it("Keep the confirmed result sends nothing more: the row is the same, however often it is asked", async () => {
    await confirmedElsewhere();
    await tap(hole7ToB(), fourAndThree(), "none");
    // Asked again of the same page (a second tap before the answer): the same question, and still nothing written.
    expect(await tap(hole7ToB(), fourAndThree(), "none")).toMatchObject({ ok: false, confirmed: { by: CAT } });
    expect(await stored()).toEqual({ holes: fourAndThree(), status: "confirmed", confirmedBy: CAT });
    expect(await onTheRecord()).toEqual([]);
  });

  it("Change it: the hole goes in, the match waits to be confirmed again, and one line is on the record", async () => {
    await confirmedElsewhere();
    const asked = await tap(hole7ToB(), fourAndThree(), "none");
    if (asked.ok || !("confirmed" in asked) || !asked.confirmed) throw new Error("the desk was not asked");
    // The yes names the confirmation it was asked about.
    expect(await tap(hole7ToB(), fourAndThree(), { ...asked.confirmed.seen, by: asked.confirmed.by })).toMatchObject({ ok: true });
    expect(await stored()).toEqual({ holes: hole7ToB(), status: "pending", confirmedBy: "" });
    expect(await onTheRecord()).toEqual([
      { actor: DAN, matchId: ids.match, detail: `${names.a} v ${names.b}: hole 7 changed by ${DAN}. The match was confirmed by ${CAT} and has to be confirmed again.` },
    ]);
  });

  it("a yes given for one confirmation is not a yes for a newer one by somebody else", async () => {
    await confirmedElsewhere();
    // Dan was asked about a confirmation by somebody who has since been replaced: the row says Cat, the yes says another name.
    expect(await tap(hole7ToB(), fourAndThree(), { card: fourAndThree(), forfeitedBy: "", by: `${MARK} Eve` })).toMatchObject({ ok: false, confirmed: { by: CAT } });
    expect((await stored()).status).toBe("confirmed");
  });

  it("a Final result: nothing is written, and the line is the two results", async () => {
    await confirmedElsewhere();
    const answer = await result("B", "1 UP", fourAndThree(), "none");
    expect(answer).toMatchObject({ ok: false, error: first, confirmed: { by: CAT, seen: { card: fourAndThree(), forfeitedBy: "" } } });
    expect(answer.confirmed?.said).toHaveLength(3);
    expect(answer.confirmed?.said[1]).toMatch(new RegExp(`^Confirmed: ${names.a} won 4&3\\. Entered here: ${names.b} won 1 up\\.$`, "i"));
    expect(await stored()).toEqual({ holes: fourAndThree(), status: "confirmed", confirmedBy: CAT });
    expect(await onTheRecord()).toEqual([]);
  });

  it("a Final result, Change it: it goes in, pending, with one line on the record", async () => {
    await confirmedElsewhere();
    const asked = await result("B", "1 UP", fourAndThree(), "none");
    if (!asked.confirmed) throw new Error("the desk was not asked");
    expect(await result("B", "1 UP", fourAndThree(), { ...asked.confirmed.seen, by: asked.confirmed.by })).toMatchObject({ ok: true });
    const now = await stored();
    expect(now.status).toBe("pending");
    expect(now.holes, "the result entered is what the club holds").not.toEqual(fourAndThree());
    expect(await onTheRecord()).toEqual([
      { actor: DAN, matchId: ids.match, detail: `${names.a} v ${names.b}: the result changed by ${DAN}. The match was confirmed by ${CAT} and has to be confirmed again.` },
    ]);
  });
});

describe("3, for an assistant: asked the same, and may answer the same", () => {
  it("an assistant's hole over a confirmation they had not seen: asked, nothing written; Change it puts it in, with their name on the record", async () => {
    await put(ids.match, fourAndThree());
    atTheDesk(CAT);
    expect(await confirmMatch(ids.match, await asShown(ids.match))).toMatchObject({ ok: true });
    asAnAssistant();
    const next = fourAndThree();
    next[6] = "B";
    const asked = await tap(next, fourAndThree(), "none");
    if (asked.ok || !("confirmed" in asked) || !asked.confirmed) throw new Error("the assistant was not asked");
    expect(asked.confirmed.by).toBe(CAT);
    expect(await stored(), "an assistant's hole went over a confirmation unasked").toEqual({ holes: fourAndThree(), status: "confirmed", confirmedBy: CAT });
    expect(await tap(next, fourAndThree(), { ...asked.confirmed.seen, by: asked.confirmed.by })).toMatchObject({ ok: true });
    expect(await stored()).toEqual({ holes: next, status: "pending", confirmedBy: "" });
    expect(await onTheRecord()).toEqual([
      { actor: EVE, matchId: ids.match, detail: `${names.a} v ${names.b}: hole 7 changed by ${EVE}. The match was confirmed by ${CAT} and has to be confirmed again.` },
    ]);
  });
});

describe("4. a desk whose page shows Confirmed has seen it", () => {
  it("gives a hole: no question, pending, one line on the record", async () => {
    await put(ids.match, fourAndThree());
    atTheDesk(CAT);
    expect(await confirmMatch(ids.match, await asShown(ids.match))).toMatchObject({ ok: true });
    atTheDesk(DAN);
    const next = fourAndThree();
    next[6] = "B";
    // The page drew it as Confirmed: it says the result it showed confirmed, and no name.
    expect(await tap(next, fourAndThree(), { card: fourAndThree(), forfeitedBy: "" })).toMatchObject({ ok: true });
    expect(await stored()).toEqual({ holes: next, status: "pending", confirmedBy: "" });
    expect(await onTheRecord()).toEqual([
      { actor: DAN, matchId: ids.match, detail: `${names.a} v ${names.b}: hole 7 changed by ${DAN}. The match was confirmed by ${CAT} and has to be confirmed again.` },
    ]);
  });

  it("a match that was never confirmed leaves no line, and is never asked about", async () => {
    await put(ids.match, fourAndThree());
    const next = fourAndThree();
    next[6] = "B";
    expect(await tap(next, fourAndThree(), "none")).toMatchObject({ ok: true });
    expect(await stored()).toMatchObject({ holes: next, status: "pending" });
    expect(await onTheRecord()).toEqual([]);
  });
});

describe("CONTROL: a door that says nothing of confirmations writes as it did", () => {
  it("a page drawn before this change is not asked, and the change is still on the record", async () => {
    await put(ids.match, fourAndThree());
    atTheDesk(CAT);
    expect(await confirmMatch(ids.match, await asShown(ids.match))).toMatchObject({ ok: true });
    atTheDesk(DAN);
    const next = fourAndThree();
    next[6] = "B";
    expect(await saveMatchHoles(ids.match, next, [fourAndThree()])).toMatchObject({ ok: true });
    expect(await stored()).toEqual({ holes: next, status: "pending", confirmedBy: "" });
    expect(await onTheRecord()).toHaveLength(1);
  });

  it("the same for a Final result from such a page: written, pending, and the line is there", async () => {
    await put(ids.match, fourAndThree());
    atTheDesk(CAT);
    expect(await confirmMatch(ids.match, await asShown(ids.match))).toMatchObject({ ok: true });
    atTheDesk(DAN);
    // No last argument, and no order before it: the call as a page open across the release makes it.
    expect(await applyMatchResult(ids.match, "B", "1 UP", null, [fourAndThree()])).toMatchObject({ ok: true });
    const now = await stored();
    expect([now.status, now.confirmedBy]).toEqual(["pending", ""]);
    expect(now.holes, "the result entered is what the club holds").not.toEqual(fourAndThree());
    expect(await onTheRecord()).toEqual([
      { actor: DAN, matchId: ids.match, detail: `${names.a} v ${names.b}: the result changed by ${DAN}. The match was confirmed by ${CAT} and has to be confirmed again.` },
    ]);
  });
});
