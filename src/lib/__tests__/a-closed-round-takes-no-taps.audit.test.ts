import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { asShown } from "./as-shown";
import { PrismaClient } from "@prisma/client";

/**
 * A CLOSED ROUND TAKES NO MATCH WRITE FROM A PLAYER, AND A SIGNED-OFF RESULT TAKES NONE EITHER (B128, 27 Nov 2026).
 *
 * `a-closed-round-is-closed.audit.test.ts` held ONE door (an individual stroke card). A closed round refused three
 * callers (`savePlayCard`, `savePlayMatchCard`, `saveScorecard`) and took every other player write of a match: the round
 * code's tapped hole and phoned-in result, the signed-in player's tap, result, stroke card and clear, a team medal
 * card, and the offline replay of any of them. The close now lives at the sink they all ask, `mayWriteMatch`
 * (`services/match-membership.ts`), and a player's team medal card asks `roundClosedRefusal` itself (no match to ask about).
 *
 * For each path: the CONTROL first (an open round takes the write and the row changes), then the round is closed and the
 * same press is refused with the ONE sentence and the `Match` row is byte for byte what it was (holes, status, who
 * confirmed, signatures, author) with no audit line written; staff on the closed round still write (the committee
 * corrects, or reopens); and once reopened the player's tap lands again. A signed-off result is refused the same way.
 *
 * Since 18 Dec 2026 so is a result in DISPUTE, and one that CONFIRMED ITSELF after a day where players approve: a phone
 * resending late put both back to pending. Every way of settling a dispute still works, and a casual round and a
 * concession more than a day old are let off.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-closed-round-takes-no-taps.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/** The round code's session, set per test; null leaves the real one (never read here). */
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({
  getPlaySession: async () => play,
  createPlaySession: async () => {},
  destroyPlaySession: async () => {},
}));

import { createSession, setActiveEvent } from "@/lib/auth";
import { addCupMatch } from "@/app/actions/cup";
import { savePlayMatchHoles, savePlayMatchResult, savePlayMatchCard } from "@/app/actions/play";
import { keepMyMatchHoles, keepMyMatchResult, keepMyMatchCard, clearMatch, confirmMatch, reopenMatch, saveTeamScorecard } from "@/app/actions/tournament";
import { ROUND_CLOSED_REFUSAL } from "@/lib/services/scorecard-write";
import { DISPUTED_MATCH_REFUSAL, MATCH_CHANGED_ELSEWHERE, SIGNED_OFF_MATCH_REFUSAL } from "@/lib/domain/pending-card";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, resultOnlyColumn } from "@/lib/domain/result-only";

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-CLOSED-TAPS";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const PARS = new Array(18).fill(4);

let eventId = "";
const stages = { holes: "", cards: "", medal: "" };
const userIds: Record<string, string> = {};
const p: Record<string, string> = {};
let medalTeam = "";

async function signIn(who: string) {
  jar.clear();
  await createSession(userIds[who]);
  await setActiveEvent(eventId);
}

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG.toLowerCase() } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} society`, kind: "society" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} cup`,
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      status: "live",
      shareToken: `${TAG}-${Date.now()}`,
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
    },
  });
  eventId = event.id;
  const course = await prisma.course.create({
    data: {
      organizationId: org.id,
      name: `${TAG} links`,
      city: "",
      pars: JSON.stringify(PARS),
      yards: "[]",
      strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
  const cup = (position: number, matchKeptBy: string) =>
    prisma.stage.create({
      data: { eventId, position, type: "Team Session", format: "Four-Ball", holes: 18, scoringBasis: "gross", courseId: course.id, lineupPublished: true, matchKeptBy },
    });
  stages.holes = (await cup(0, "holes")).id;
  stages.cards = (await cup(1, "cards")).id;
  // A team stroke round (a four-ball medal): its cards have NO match.
  stages.medal = (
    await prisma.stage.create({
      data: { eventId, position: 2, type: "Stroke Play Round", format: "Four-Ball", holes: 18, scoringBasis: "net", courseId: course.id },
    })
  ).id;

  const blues = await prisma.group.create({ data: { eventId, name: `${TAG} Blues`, position: 0 } });
  const whites = await prisma.group.create({ data: { eventId, name: `${TAG} Whites`, position: 1 } });
  let seed = 0;
  for (const [who, flight] of [["a1", blues.id], ["a2", blues.id], ["b1", whites.id], ["b2", whites.id]] as const) {
    const row = await prisma.player.create({
      data: { eventId, name: `${TAG} ${who}`, email: at(who), seed: ++seed, status: "confirmed", handicap: 10, groupId: flight },
    });
    p[who] = row.id;
    userIds[who] = (await prisma.user.create({ data: { email: at(who), name: who, password: "x", emailVerifiedAt: new Date() } })).id;
    await prisma.account.create({ data: { eventId, email: at(who), name: who, role: "player" } });
  }
  userIds.org = (await prisma.user.create({ data: { email: at("org"), name: "org", password: "x", emailVerifiedAt: new Date() } })).id;
  await prisma.account.create({ data: { eventId, email: at("org"), name: "org", role: "admin" } });

  await signIn("org");
  for (const s of [stages.holes, stages.cards]) expect(await addCupMatch(s, [p.a1, p.a2], [p.b1, p.b2])).toEqual({ ok: true });
  medalTeam = (
    await prisma.team.create({
      data: { eventId, stageId: stages.medal, name: `${TAG} side A`, members: { create: [{ playerId: p.a1 }, { playerId: p.a2 }] } },
    })
  ).id;
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const matchIn = (stageId: string) => prisma.match.findFirstOrThrow({ where: { eventId, stageId } });
const card = (holes: Record<number, number>) => PARS.map((_, h) => holes[h] ?? null);
const tapped = (first: "A" | "B" | "H") => PARS.map((_, h) => (h === 0 ? first : null));
const closeRound = (stageId: string) => prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
const openRound = (stageId: string) => prisma.stage.update({ where: { id: stageId }, data: { closedAt: null } });
const audits = () => prisma.auditLog.count({ where: { eventId } });

/** Every column a write to a match touches, as the row holds it. */
const snapshot = async (matchId: string) => {
  const m = await prisma.match.findUniqueOrThrow({ where: { id: matchId } });
  return { holes: m.holes, scoreStatus: m.scoreStatus, confirmedById: m.confirmedById, attestedBy: m.attestedBy, enteredBy: m.enteredBy, enteredById: m.enteredById, scoredAt: m.scoredAt };
};

const asCode = async (who: string, stageId: string) => {
  play = { eventId, stageId, playerId: p[who], playerName: `${TAG} ${who}`, roundLabel: "Round 1" };
};

beforeEach(async () => {
  for (const s of Object.values(stages)) await openRound(s);
  for (const s of [stages.holes, stages.cards]) {
    await prisma.match.updateMany({
      where: { eventId, stageId: s },
      // `resultOnly` with them: a result typed in one row was still marked in the next.
      data: { holes: JSON.stringify(PARS.map(() => null)), resultOnly: "", scoreStatus: "pending", scoredAt: null, confirmedById: null, confirmedBy: "", attestedBy: "[]", enteredBy: "", enteredById: "" },
    });
  }
  await prisma.teamScorecard.deleteMany({ where: { stageId: stages.medal } });
  await prisma.teamScorecard.deleteMany({ where: { eventId } });
  await prisma.scorecard.deleteMany({ where: { eventId } });
  await prisma.matchScorecard.deleteMany({ where: { match: { eventId } } });
  play = null;
});

/** One refused path: a control on the open round, the refusal on the closed one, the row untouched, and the reopen. */
type Door = {
  name: string;
  stage: "holes" | "cards";
  who: "a1";
  /** Makes the press as the player; the answer's refusal, or null when the write was taken. */
  press: (matchId: string) => Promise<string | null>;
};

const refusalOf = (r: { ok?: boolean; error?: string } | void) => (r && r.ok === false ? (r.error ?? "") : null);

const doors: Door[] = [
  {
    name: "the round code's tapped hole (savePlayMatchHoles)",
    stage: "holes",
    who: "a1",
    press: async (id) => {
      await asCode("a1", stages.holes);
      return refusalOf(await savePlayMatchHoles(id, tapped("A")));
    },
  },
  {
    name: "the round code's phoned-in result (savePlayMatchResult)",
    stage: "holes",
    who: "a1",
    press: async (id) => {
      await asCode("a1", stages.holes);
      return refusalOf(await savePlayMatchResult(id, "A", "3&2"));
    },
  },
  {
    name: "the round code's stroke card for a match (savePlayMatchCard)",
    stage: "cards",
    who: "a1",
    press: async (id) => {
      await asCode("a1", stages.cards);
      return refusalOf(await savePlayMatchCard(id, card({ 0: 4 })));
    },
  },
  {
    name: "the signed-in player's tapped hole (keepMyMatchHoles)",
    stage: "holes",
    who: "a1",
    press: async (id) => {
      await signIn("a1");
      return refusalOf(await keepMyMatchHoles(id, tapped("A")));
    },
  },
  {
    name: "the signed-in player's result (keepMyMatchResult)",
    stage: "holes",
    who: "a1",
    press: async (id) => {
      await signIn("a1");
      return refusalOf(await keepMyMatchResult(id, "A", "3&2"));
    },
  },
  {
    name: "the signed-in player's stroke card for a match (keepMyMatchCard)",
    stage: "cards",
    who: "a1",
    press: async (id) => {
      await signIn("a1");
      return refusalOf(await keepMyMatchCard(id, card({ 0: 4 })));
    },
  },
];

describe("every player's match write, closed round", () => {
  for (const door of doors) {
    it(`${door.name}: taken while the round is open, refused once it is closed, the row unchanged, taken again once reopened`, async () => {
      const stageId = stages[door.stage];
      const m = await matchIn(stageId);
      const before = await snapshot(m.id);

      // CONTROL: an open round takes it, and the row changes.
      expect(await door.press(m.id), "CONTROL: the open round refused the player").toBeNull();
      const taken = await snapshot(m.id);
      expect(taken, "CONTROL: the write did not change the row").not.toEqual(before);

      // Put the row back, then close.
      await prisma.match.update({ where: { id: m.id }, data: { holes: before.holes, scoreStatus: "pending", scoredAt: null, confirmedById: null, attestedBy: "[]", enteredBy: "", enteredById: "" } });
      await prisma.teamScorecard.deleteMany({ where: { matchId: m.id } });
      await prisma.matchScorecard.deleteMany({ where: { matchId: m.id } });
      const still = await snapshot(m.id);
      const logged = await audits();
      await closeRound(stageId);

      expect(await door.press(m.id), "the closed round took the player's write").toBe(ROUND_CLOSED_REFUSAL);
      expect(await snapshot(m.id), "the closed round's match row changed").toEqual(still);
      expect(await prisma.teamScorecard.count({ where: { matchId: m.id } }), "a card row was written").toBe(0);
      expect(await prisma.matchScorecard.count({ where: { matchId: m.id } }), "a card row was written").toBe(0);
      expect(await audits(), "an audit line was written for a refused write").toBe(logged);

      // Reopened: the same press lands again.
      await openRound(stageId);
      expect(await door.press(m.id), "the reopened round refused the player").toBeNull();
      expect(await snapshot(m.id)).not.toEqual(still);
    });
  }

  it("the signed-in player's clear (clearMatch) is refused on a closed round and the card is kept", async () => {
    const m = await matchIn(stages.holes);
    await signIn("a1");
    expect(refusalOf(await keepMyMatchHoles(m.id, tapped("A"))), "CONTROL: the tap").toBeNull();
    const kept = await snapshot(m.id);
    await closeRound(stages.holes);
    expect(await clearMatch(m.id)).toEqual({ ok: false, error: ROUND_CLOSED_REFUSAL });
    expect(await snapshot(m.id)).toEqual(kept);
    await openRound(stages.holes);
    expect(await clearMatch(m.id, undefined, [tapped("A")]), "CONTROL: reopened, the clear is taken").toMatchObject({ ok: true });
  });

  it("a team medal card (no match) is refused on a closed round", async () => {
    await signIn("a1");
    const strokes = PARS.map((par, h) => (h % 3 === 0 ? par + 1 : par));
    expect(await saveTeamScorecard(medalTeam, p.a1, "", strokes), "CONTROL: the open round takes it").toEqual({ ok: true, writeNo: expect.any(Number) });
    await prisma.teamScorecard.deleteMany({ where: { stageId: stages.medal } });
    await closeRound(stages.medal);
    expect(await saveTeamScorecard(medalTeam, p.a1, "", strokes)).toEqual({ ok: false, error: ROUND_CLOSED_REFUSAL });
    expect(await prisma.teamScorecard.count({ where: { stageId: stages.medal } })).toBe(0);
    // Staff exemption: the committee writes on a closed round.
    await signIn("org");
    expect(await saveTeamScorecard(medalTeam, p.a1, "", strokes), "staff are exempt: the committee corrects").toEqual({ ok: true, writeNo: expect.any(Number) });
  });
});

describe("staff are exempt on a closed round (the committee corrects, or reopens)", () => {
  it("the secretary's tap and result are taken", async () => {
    const m = await matchIn(stages.holes);
    await closeRound(stages.holes);
    await signIn("org");
    expect(await keepMyMatchHoles(m.id, tapped("B"))).toMatchObject({ ok: true });
    expect(await keepMyMatchResult(m.id, "A", "2&1")).toEqual({ ok: true, writeNo: expect.any(Number) });
    // As her screen sends it: a Final result is cleared by name (`match-started-from.ts`).
    expect(await clearMatch(m.id, undefined, [JSON.parse((await snapshot(m.id)).holes)])).toMatchObject({ ok: true });
  });
});

describe("a result the committee signed off takes no player's write", () => {
  const signedOff = async (m: { id: string }) => {
    await prisma.match.update({
      where: { id: m.id },
      data: { holes: JSON.stringify(PARS.map((_, h) => (h < 5 ? "A" : null))), scoreStatus: "confirmed", scoredAt: new Date(), confirmedById: userIds.org, attestedBy: "[]" },
    });
    return snapshot(m.id);
  };

  it("the round code cannot send it back to pending (hole by hole, or as a result)", async () => {
    const m = await matchIn(stages.holes);
    const fixed = await signedOff(m);
    await asCode("a1", stages.holes);
    expect(await savePlayMatchHoles(m.id, tapped("B"))).toMatchObject({ ok: false, error: SIGNED_OFF_MATCH_REFUSAL });
    expect(await savePlayMatchResult(m.id, "B", "3&2")).toMatchObject({ ok: false, error: SIGNED_OFF_MATCH_REFUSAL });
    expect(await snapshot(m.id)).toEqual(fixed);
  });

  it("the signed-in player cannot write a result over it", async () => {
    const m = await matchIn(stages.holes);
    const fixed = await signedOff(m);
    await signIn("a1");
    expect(await keepMyMatchResult(m.id, "B", "3&2")).toEqual({ ok: false, error: SIGNED_OFF_MATCH_REFUSAL });
    expect(await snapshot(m.id)).toEqual(fixed);
  });

  it("CONTROL: staff still correct it (Reopen is the committee's way, and a correction goes back through approval)", async () => {
    const m = await matchIn(stages.holes);
    await signedOff(m);
    await signIn("org");
    expect(await keepMyMatchResult(m.id, "B", "3&2")).toEqual({ ok: true, writeNo: expect.any(Number) });
    expect((await snapshot(m.id)).scoreStatus).toBe("pending");
  });
});

/**
 * A PHONE'S LATE RESEND LEAVES A SETTLED RESULT ALONE (18 Dec 2026). Each door first makes its press on a match nobody
 * has settled (the control), then the result is settled and the same press comes again, as a phone's queue sends it.
 */
describe("a player's late save and a result in dispute, or one that confirmed itself", () => {
  const A_DAY_AND_MORE = 25 * 60 * 60 * 1000;
  const TEN_UP = PARS.map((_, h) => (h < 10 ? ("A" as const) : null));
  const WON = JSON.stringify(TEN_UP);
  /** The card put right on a phone that shows those ten holes: every page since 12 Dec 2026 says what it read. */
  const putRight = (id: string) => savePlayMatchHoles(id, tapped("B"), { readHoles: TEN_UP });
  const approvedBy = (scoreApproval: "staff" | "players", shape = "series") =>
    prisma.event.update({ where: { id: eventId }, data: { scoreApproval, shape } });
  const put = async (id: string, scoreStatus: "pending" | "disputed", scoredAt: Date, holes?: string) => {
    await prisma.match.update({ where: { id }, data: { scoreStatus, scoredAt, ...(holes ? { holes } : {}) } });
    return snapshot(id);
  };
  const yesterday = () => new Date(Date.now() - A_DAY_AND_MORE);
  const cards = async (id: string) => [await prisma.teamScorecard.count({ where: { matchId: id } }), await prisma.matchScorecard.count({ where: { matchId: id } })];

  beforeEach(() => approvedBy("staff"));
  afterAll(() => approvedBy("staff"));

  for (const door of doors) {
    it(`${door.name}: refused in dispute, and refused once the result has confirmed itself`, async () => {
      const m = await matchIn(stages[door.stage]);
      expect(await door.press(m.id), "CONTROL: nobody has settled it").toBeNull();
      const written = await cards(m.id);

      const disputed = await put(m.id, "disputed", new Date());
      const logged = await audits();
      expect(await door.press(m.id), "the late save was taken over a dispute").toBe(DISPUTED_MATCH_REFUSAL);
      expect(await snapshot(m.id), "the disputed row changed").toEqual(disputed);

      await approvedBy("players");
      const stood = await put(m.id, "pending", yesterday());
      expect(await door.press(m.id), "the late save was taken over a result that had confirmed itself").toBe(SIGNED_OFF_MATCH_REFUSAL);
      expect(await snapshot(m.id), "the settled row changed").toEqual(stood);
      expect(await cards(m.id), "a card row was written").toEqual(written);
      expect(await audits(), "an audit line was written for a refused write").toBe(logged);
    });
  }

  it("the signed-in player's clear leaves a disputed result where it is", async () => {
    const m = await matchIn(stages.holes);
    const disputed = await put(m.id, "disputed", new Date(), WON);
    await signIn("a1");
    expect(await clearMatch(m.id)).toEqual({ ok: false, error: DISPUTED_MATCH_REFUSAL });
    expect(await snapshot(m.id)).toEqual(disputed);
  });

  it("CONTROL: where the committee approves, a day changes nothing; and inside the day the players may still correct", async () => {
    const m = await matchIn(stages.holes);
    await asCode("a1", stages.holes);
    await put(m.id, "pending", yesterday(), WON);
    expect(await putRight(m.id), "the committee approves here").toMatchObject({ ok: true });
    await approvedBy("players");
    await put(m.id, "pending", new Date(), WON);
    expect(await putRight(m.id), "the day is not up").toMatchObject({ ok: true });
  });

  it("CONTROL: on a casual round friends may correct a score at any time", async () => {
    const m = await matchIn(stages.holes);
    await approvedBy("players", "match");
    await put(m.id, "pending", yesterday(), WON);
    await asCode("a1", stages.holes);
    expect(await putRight(m.id)).toMatchObject({ ok: true });
    expect((await snapshot(m.id)).holes).toBe(JSON.stringify(tapped("B")));
  });

  it("a page from before 12 Dec 2026 does not say what it read: its blanks take no hole off where a typed result has been replaced, and a page of today is taken", async () => {
    const m = await matchIn(stages.holes);
    await asCode("a1", stages.holes);
    const marked = (resultOnly: string) => prisma.match.update({ where: { id: m.id }, data: { resultOnly } });
    // Phoned in as 3&2, then ten holes tapped over it. The older page may still show the result, over a blank card.
    const stood = await put(m.id, "pending", new Date(), WON);
    await marked(resultOnlyColumn(marginToHoles("B", "3&2", 18), NO_NINES));
    expect(await savePlayMatchHoles(m.id, tapped("B")), "one hole sent, nine blank over the club's").toEqual({ ok: false, error: MATCH_CHANGED_ELSEWHERE, writeNo: expect.any(Number) });
    expect(await snapshot(m.id), "the ten holes stand").toEqual(stood);
    // And a page that says it read the 3&2: refused, and handed the holes that took its place, or the phone has nothing to ask about.
    expect(await savePlayMatchHoles(m.id, tapped("B"), { readHoles: marginToHoles("B", "3&2", 18) }), "the answer does not say what the club holds now").toEqual({ ok: false, error: MATCH_CHANGED_ELSEWHERE, replaced: TEN_UP, writeNo: expect.any(Number) });
    expect(await snapshot(m.id), "and the ten holes still stand").toEqual(stood);
    expect(await putRight(m.id), "the same card from a page that says it read the ten").toMatchObject({ ok: true });
    expect((await snapshot(m.id)).holes).toBe(JSON.stringify(tapped("B")));

    await put(m.id, "pending", new Date(), WON);
    await marked("");
    expect(await savePlayMatchHoles(m.id, tapped("B")), "CONTROL: no result was ever typed, so the older page is taken as before").toMatchObject({ ok: true });

    await put(m.id, "pending", new Date(), WON);
    await marked(JSON.stringify({ worked: marginToHoles("B", "3&2", 18) }));
    expect(await savePlayMatchHoles(m.id, tapped("B")), "a mark of another kind is not a typed result").toMatchObject({ ok: true });
  });

  it("a concession is let off: a day later, where players approve, a late hole and a typed result are taken; in dispute it is refused", async () => {
    const m = await matchIn(stages.holes);
    await approvedBy("players");
    await put(m.id, "pending", yesterday());
    await prisma.match.update({ where: { id: m.id }, data: { forfeitedBy: m.teamBId } });
    const conceded = async () => (await prisma.match.findUniqueOrThrow({ where: { id: m.id } })).forfeitedBy;
    try {
      expect(await conceded(), "CONTROL: the match is conceded").not.toBe("");
      await asCode("a1", stages.holes);
      expect(await savePlayMatchHoles(m.id, tapped("A")), "a late hole").toMatchObject({ ok: true });
      expect((await snapshot(m.id)).holes, "the late hole is kept").toBe(JSON.stringify(tapped("A")));
      expect(await conceded(), "the concession stands under it").toBe(m.teamBId);

      await put(m.id, "pending", yesterday());
      expect(await savePlayMatchResult(m.id, "A", "3&2"), "a typed result").toMatchObject({ ok: true });

      const disputed = await put(m.id, "disputed", new Date());
      expect(await conceded(), "CONTROL: still conceded when it is disputed").toBe(m.teamBId);
      expect(await savePlayMatchHoles(m.id, tapped("A")), "a concession in dispute").toEqual({ ok: false, error: DISPUTED_MATCH_REFUSAL });
      expect(await snapshot(m.id)).toEqual(disputed);
    } finally {
      await prisma.match.update({ where: { id: m.id }, data: { forfeitedBy: "" } });
    }
  });

  it("the committee still settles a dispute: a corrected result, Confirm, or Reopen, and then the players may enter it", async () => {
    const m = await matchIn(stages.holes);
    await put(m.id, "disputed", new Date(), WON);
    await signIn("org");
    expect(await keepMyMatchResult(m.id, "B", "3&2"), "a corrected result").toEqual({ ok: true, writeNo: expect.any(Number) });
    expect((await snapshot(m.id)).scoreStatus).toBe("pending");

    await put(m.id, "disputed", new Date(), WON);
    expect((await confirmMatch(m.id, await asShown(m.id))).ok, "Confirm").toBe(true);
    expect((await snapshot(m.id)).scoreStatus).toBe("confirmed");

    await put(m.id, "disputed", new Date(), WON);
    expect(await reopenMatch(m.id), "Reopen").toEqual({ ok: true });
    await asCode("a1", stages.holes);
    expect(await putRight(m.id), "reopened, the players may enter it").toMatchObject({ ok: true });
  });

  it("a result that confirmed itself is the players' again once an organizer reopens it", async () => {
    const m = await matchIn(stages.holes);
    await approvedBy("players");
    await put(m.id, "pending", yesterday(), WON);
    await signIn("org");
    expect(await reopenMatch(m.id)).toEqual({ ok: true });
    await asCode("a1", stages.holes);
    expect(await putRight(m.id)).toMatchObject({ ok: true });
  });

  it("where players approve, the other side's Confirm still ends a dispute", async () => {
    const m = await matchIn(stages.holes);
    await approvedBy("players");
    await asCode("a1", stages.holes);
    expect(await savePlayMatchResult(m.id, "A", "3&2")).toMatchObject({ ok: true });
    await put(m.id, "disputed", new Date());
    await signIn("b1");
    expect((await confirmMatch(m.id, await asShown(m.id))).ok).toBe(true);
    expect((await snapshot(m.id)).scoreStatus).toBe("confirmed");
  });
});
