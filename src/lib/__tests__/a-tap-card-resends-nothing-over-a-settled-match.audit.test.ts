import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { HoleResult } from "@/lib/domain";

/**
 * A TAP CARD'S OWN RESEND WRITES NOTHING OVER A MATCH THE CLUB HAS SETTLED (QA gate on #1554, 8 Dec 2026, TOP).
 *
 * The tap card (`MatchKeeper`) keeps every tap on the phone and sends it again by itself: when the signal returns,
 * and when the card is opened later and finds a copy on the phone. Both of its doors — the signed-in player's
 * `keepMyMatchHoles` (`/me/match`, and the cup's Score entry) and the round code's `savePlayMatchHoles` (`/play`) —
 * refused such a save only over a STORED "confirmed". Over a concession, a dispute, a result signed off by the clock
 * or a card the club already had decided they wrote: back to pending, signatures wiped and, outside a cup, the
 * concession cleared, with nobody pressing anything.
 *
 * Each settled state is reached through the action the person who settles it presses — the committee concedes
 * (`forfeitMatch`) and signs off (`confirmMatches`), the opponent disputes (`disputeMatch`), the player's own taps
 * finish the match — and for auto-confirmed, the one state no press makes, the day's wait is written to `scoredAt` after
 * the player's own taps finished the card under "players approve". Then the phone's resend (`how` absent or
 * `{ pressedOnSettled: false }`, as `MatchKeeper` sends a kept copy or a retry) is pressed through each door, and:
 *
 *   - CONTROL: into an open match it lands;
 *   - over each settled state it is refused in words and the row is exactly as the settler left it;
 *   - undone (the concession withdrawn), the same resend lands;
 *   - the card the club already holds, sent again (a lost answer), is taken without a write;
 *   - a tap PRESSED on a settled card (`{ pressedOnSettled: true }`) still lands: a finished match is corrected on
 *     purpose before it is signed off — the flag lets through only what a press always could;
 *   - but a PLAYER's press over a concession, a dispute or a sign-off by the clock is refused: the committee resolves
 *     those, not a phone (QA gate 1575/1578);
 *   - anything but a strict `true` from the client reads as not pressed;
 *   - the STAFF card's retry (`saveMatchHoles` with a starting card) is held over a dispute and a concession too,
 *     while the committee's own press on the disputed card still resolves it (QA gate 1575/1578).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-tap-card-resends-nothing-over-a-settled-match.audit.test.ts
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

/** The round code's session, set per press; null when the press is not the round code's. */
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({
  getPlaySession: async () => play,
  createPlaySession: async () => {},
  destroyPlaySession: async () => {},
}));

import { createSession, setActiveEvent } from "@/lib/auth";
import { savePlayMatchHoles, savePlayMatchResult } from "@/app/actions/play";
import { keepMyMatchHoles, keepMyMatchResult, saveMatchHoles, forfeitMatch, confirmMatches, disputeMatch } from "@/app/actions/tournament";
import { effectiveScoreStatus, settingsOf } from "@/lib/services/tournament";
import { allowsAutoConfirm } from "@/lib/tournament-settings";
import { KEPT_MATCH_SETTLED_REFUSAL } from "@/lib/domain/kept-match-save";

const prisma = new PrismaClient();
const TAG = "zz-tap-card-settled";
const at = (who: string) => `${TAG}.${who}@example.invalid`;

let eventId = "";
let stageId = "";
let matchId = "";
/** Read from the round the fixture made, never assumed. */
let roundHoles = 0;
const p: Record<string, string> = {};
const userIds: Record<string, string> = {};

async function signIn(who: "ailsa" | "bram" | "org") {
  jar.clear();
  await createSession(userIds[who]);
  await setActiveEvent(eventId);
}

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} matchplay`,
      status: "live",
      format: "match",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}-${Date.now()}`,
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(380)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
    },
  });
  eventId = event.id;
  const group = await prisma.group.create({ data: { eventId, name: `${TAG} flight`, position: 0 } });
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 18 },
  });
  stageId = stage.id;
  roundHoles = stage.holes;
  for (const [i, who] of (["ailsa", "bram"] as const).entries()) {
    const row = await prisma.player.create({
      data: { eventId, groupId: group.id, name: `${TAG} ${who}`, email: at(who), status: "confirmed", seed: i + 1, handicap: 0 },
    });
    p[who] = row.id;
    userIds[who] = (await prisma.user.create({ data: { email: at(who), name: who, password: "x", emailVerifiedAt: new Date() } })).id;
    await prisma.account.create({ data: { eventId, email: at(who), name: who, role: "player" } });
  }
  userIds.org = (await prisma.user.create({ data: { email: at("org"), name: "org", password: "x", emailVerifiedAt: new Date() } })).id;
  await prisma.account.create({ data: { eventId, email: at("org"), name: "org", role: "admin" } });
  matchId = (
    await prisma.match.create({
      data: { eventId, stageId, groupId: group.id, round: 1, playerAId: p.ailsa, playerBId: p.bram, holes: JSON.stringify(new Array(roundHoles).fill(null)) },
    })
  ).id;
}, 120_000);

beforeEach(async () => {
  await prisma.event.update({ where: { id: eventId }, data: { scoreApproval: "staff" } });
  await prisma.match.update({
    where: { id: matchId },
    data: { holes: JSON.stringify(new Array(roundHoles).fill(null)), scoreStatus: "pending", forfeitedBy: "", scoredAt: null, confirmedById: null, confirmedBy: "", attestedBy: "[]", enteredBy: "", enteredById: "" },
  });
  play = null;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** A card of the round's length with its first holes set, in order. */
const card = (...first: HoleResult[]): HoleResult[] => first.concat(new Array<HoleResult>(roundHoles).fill(null)).slice(0, roundHoles);
/** Won by Ailsa with every hole to the closeout: ten up with eight to play, on eighteen. */
const closedOut = () => card(...new Array<HoleResult>(Math.floor(roundHoles / 2) + 1).fill("A"));

/** Every column a tap card's write touches, as the row holds it. */
const snapshot = async () => {
  const m = await prisma.match.findUniqueOrThrow({ where: { id: matchId } });
  return { holes: m.holes, scoreStatus: m.scoreStatus, forfeitedBy: m.forfeitedBy, scoredAt: m.scoredAt, confirmedById: m.confirmedById, confirmedBy: m.confirmedBy, attestedBy: m.attestedBy, enteredBy: m.enteredBy };
};
const holesNow = async () => JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: matchId } })).holes) as HoleResult[];

/** The refusal in words, or null when the write was taken. */
const refusalOf = (r: { ok?: boolean; error?: string }) => (r.ok === false ? (r.error ?? "") : null);

type How = { pressedOnSettled?: unknown } | undefined;
/** The two doors a tap card sends through, pressed as Ailsa's phone presses them. */
const doors: Array<{ name: string; send: (holes: HoleResult[], how?: How) => Promise<string | null> }> = [
  {
    name: "the signed-in player's card (keepMyMatchHoles)",
    send: async (holes, how) => {
      await signIn("ailsa");
      return refusalOf(await keepMyMatchHoles(matchId, holes, how as never));
    },
  },
  {
    name: "the round code's card (savePlayMatchHoles)",
    send: async (holes, how) => {
      play = { eventId, stageId, playerId: p.ailsa, playerName: `${TAG} ailsa`, roundLabel: "Round 1" };
      try {
        return refusalOf(await savePlayMatchHoles(matchId, holes, how as never));
      } finally {
        play = null;
      }
    },
  },
];

const effectiveNow = async () => {
  const [m, event] = await Promise.all([prisma.match.findUniqueOrThrow({ where: { id: matchId } }), prisma.event.findUniqueOrThrow({ where: { id: eventId } })]);
  return effectiveScoreStatus(m, allowsAutoConfirm(settingsOf(event)));
};

for (const door of doors) {
  describe(door.name, () => {
    it("CONTROL: into a match still being played, the phone's resend lands", async () => {
      expect(await door.send(card("A"))).toBeNull();
      expect(await door.send(card("A", "A"), { pressedOnSettled: false })).toBeNull();
      expect(await holesNow()).toEqual(card("A", "A"));
    });

    it("CONCEDED by the committee: the resend is refused in words and the concession stands; withdrawn, it lands", async () => {
      expect(await door.send(card("A"))).toBeNull();
      await signIn("org");
      expect(await forfeitMatch(matchId, p.bram)).toEqual({ ok: true });
      const before = await snapshot();
      expect(before.forfeitedBy, "CONTROL: the concession was recorded").toBe(p.bram);

      expect(await door.send(card("A", "A")), "a resend was written over a concession").toBe(KEPT_MATCH_SETTLED_REFUSAL);
      expect(await snapshot(), "the conceded match changed with nobody pressing anything").toEqual(before);

      await signIn("org");
      expect(await forfeitMatch(matchId, "")).toEqual({ ok: true });
      expect(await door.send(card("A", "A"))).toBeNull();
      expect(await holesNow()).toEqual(card("A", "A"));
    });

    it("DISPUTED by the opponent: the resend is refused in words and the dispute stays for the committee", async () => {
      expect(await door.send(card("A", "B"))).toBeNull();
      await signIn("bram");
      expect(await disputeMatch(matchId)).toEqual({ ok: true });
      const before = await snapshot();
      expect(before.scoreStatus, "CONTROL: the dispute was recorded").toBe("disputed");

      expect(await door.send(card("A", "B", "A")), "a resend was written over a dispute").toBe(KEPT_MATCH_SETTLED_REFUSAL);
      expect(await snapshot(), "the dispute disappeared with nobody pressing anything").toEqual(before);
    });

    it("SIGNED OFF by the committee: the resend is refused and the sign-off stands", async () => {
      expect(await door.send(closedOut())).toBeNull();
      await signIn("org");
      expect((await confirmMatches([matchId])).confirmed).toBe(1);
      const before = await snapshot();

      const said = await door.send(card("A", "B"));
      expect(said, "a resend was written over a sign-off").toMatch(/signed off/);
      expect(await snapshot()).toEqual(before);
    });

    it("AUTO-CONFIRMED (players approve, a day after the player's own taps finished it): the resend is refused", async () => {
      await prisma.event.update({ where: { id: eventId }, data: { scoreApproval: "players" } });
      expect(await door.send(closedOut())).toBeNull();
      // The one state no press makes: the day's wait, written to the time the card was finished.
      const scoredAt = (await prisma.match.findUniqueOrThrow({ where: { id: matchId } })).scoredAt;
      expect(scoredAt, "CONTROL: the finished card was stamped as scored").not.toBeNull();
      await prisma.match.update({ where: { id: matchId }, data: { scoredAt: new Date(scoredAt!.getTime() - 25 * 60 * 60 * 1000) } });
      expect(await effectiveNow(), "CONTROL: the row reads as signed off by the clock").toBe("auto-confirmed");
      const before = await snapshot();

      const changed = closedOut();
      changed[1] = "B";
      expect(await door.send(changed), "a resend was written over an auto-confirmed result").toBe(KEPT_MATCH_SETTLED_REFUSAL);
      expect(await snapshot()).toEqual(before);
    });

    it("FINISHED, awaiting approval: a resend that changes it is refused; the same card again is taken without a write; a tap pressed on the finished card lands", async () => {
      expect(await door.send(closedOut()), "CONTROL: the closing hole goes into a match in play").toBeNull();
      const before = await snapshot();

      const changed = closedOut();
      changed[1] = "B";
      expect(await door.send(changed), "a resend was written over a decided card").toBe(KEPT_MATCH_SETTLED_REFUSAL);
      expect(await snapshot()).toEqual(before);

      // The closing hole's save landed and its answer was lost: sent again, it is taken, and nothing is written.
      expect(await door.send(closedOut()), "a retry of the card the club holds was refused").toBeNull();
      expect(await snapshot()).toEqual(before);

      // Ailsa sees "Match over" and corrects hole 2 on purpose: pressed on a settled card, it lands.
      expect(await door.send(changed, { pressedOnSettled: true })).toBeNull();
      expect(await holesNow()).toEqual(changed);
    });

    it("a PLAYER's tap pressed on the settled card does not undo a concession, a dispute or a sign-off by the clock (QA gate 1575/1578)", async () => {
      const pressed = { pressedOnSettled: true };
      // Conceded by the committee.
      expect(await door.send(card("A"))).toBeNull();
      await signIn("org");
      expect(await forfeitMatch(matchId, p.bram)).toEqual({ ok: true });
      let before = await snapshot();
      expect(await door.send(card("A", "A"), pressed), "a player's press undid a concession").toBe(KEPT_MATCH_SETTLED_REFUSAL);
      expect(await snapshot()).toEqual(before);
      await signIn("org");
      expect(await forfeitMatch(matchId, "")).toEqual({ ok: true });

      // Disputed by the opponent.
      await signIn("bram");
      expect(await disputeMatch(matchId)).toEqual({ ok: true });
      before = await snapshot();
      expect(before.scoreStatus, "CONTROL: the dispute was recorded").toBe("disputed");
      expect(await door.send(card("A", "B"), pressed), "a player's press undid a dispute").toBe(KEPT_MATCH_SETTLED_REFUSAL);
      expect(await snapshot()).toEqual(before);
    });

    it("a PLAYER's tap pressed on a card signed off by the clock is refused too", async () => {
      await prisma.event.update({ where: { id: eventId }, data: { scoreApproval: "players" } });
      expect(await door.send(closedOut())).toBeNull();
      const scoredAt = (await prisma.match.findUniqueOrThrow({ where: { id: matchId } })).scoredAt;
      await prisma.match.update({ where: { id: matchId }, data: { scoredAt: new Date(scoredAt!.getTime() - 25 * 60 * 60 * 1000) } });
      expect(await effectiveNow(), "CONTROL: the row reads as signed off by the clock").toBe("auto-confirmed");
      const before = await snapshot();
      const changed = closedOut();
      changed[1] = "B";
      expect(await door.send(changed, { pressedOnSettled: true }), "a player's press undid an auto-confirmed result").toBe(KEPT_MATCH_SETTLED_REFUSAL);
      expect(await snapshot()).toEqual(before);
    });

    it("anything but a strict true from the client reads as not pressed on a settled card", async () => {
      expect(await door.send(card("A"))).toBeNull();
      await signIn("org");
      expect(await forfeitMatch(matchId, p.bram)).toEqual({ ok: true });
      const before = await snapshot();
      for (const how of [{ pressedOnSettled: "true" }, { pressedOnSettled: 1 }, { pressedOnSettled: null }, {}] as How[]) {
        expect(await door.send(card("A", "A"), how), JSON.stringify(how)).toBe(KEPT_MATCH_SETTLED_REFUSAL);
      }
      expect(await snapshot()).toEqual(before);
    });
  });
}

/**
 * THE SAME CARD'S "FINAL RESULT" (Security Lead on #1578, 8 Dec 2026). Beside the holes, `MatchKeeper` has a Final
 * result tab: "3&2", Save result. Its doors — `keepMyMatchResult` (signed in) and `savePlayMatchResult` (round code) —
 * asked only for a stored "confirmed", so one press put a dispute, a concession or a sign-off by the clock back to
 * pending. The sink every player match write asks (`mayWriteMatch`) now refuses them, in the card's own words.
 */
const resultDoors: Array<{ name: string; send: (winner: "A" | "B" | "H", margin: string) => Promise<string | null> }> = [
  {
    name: "the signed-in player's Final result (keepMyMatchResult)",
    send: async (winner, margin) => {
      await signIn("ailsa");
      return refusalOf(await keepMyMatchResult(matchId, winner, margin));
    },
  },
  {
    name: "the round code's Final result (savePlayMatchResult)",
    send: async (winner, margin) => {
      play = { eventId, stageId, playerId: p.ailsa, playerName: `${TAG} ailsa`, roundLabel: "Round 1" };
      try {
        return refusalOf(await savePlayMatchResult(matchId, winner, margin));
      } finally {
        play = null;
      }
    },
  },
];

for (const door of resultDoors) {
  describe(door.name, () => {
    it("CONTROL: into a match still being played, the result lands", async () => {
      expect(await door.send("A", "3&2")).toBeNull();
      expect((await snapshot()).scoreStatus).toBe("pending");
      expect((await holesNow()).filter((h) => h !== null).length, "CONTROL: a 3&2 is sixteen holes").toBe(roundHoles - 2);
    });

    it("CONCEDED by the committee: the player's result is refused in words and the concession stands", async () => {
      expect(await door.send("A", "3&2")).toBeNull();
      await signIn("org");
      expect(await forfeitMatch(matchId, p.bram)).toEqual({ ok: true });
      const before = await snapshot();
      expect(before.forfeitedBy, "CONTROL: the concession was recorded").toBe(p.bram);
      expect(await door.send("B", "2&1"), "a player's result undid a concession").toBe(KEPT_MATCH_SETTLED_REFUSAL);
      expect(await snapshot()).toEqual(before);
    });

    it("DISPUTED by the opponent: the player's result is refused in words and the dispute stays", async () => {
      expect(await door.send("A", "3&2")).toBeNull();
      await signIn("bram");
      expect(await disputeMatch(matchId)).toEqual({ ok: true });
      const before = await snapshot();
      expect(before.scoreStatus, "CONTROL: the dispute was recorded").toBe("disputed");
      expect(await door.send("A", "4&3"), "a player's result undid a dispute").toBe(KEPT_MATCH_SETTLED_REFUSAL);
      expect(await snapshot()).toEqual(before);
    });

    it("AUTO-CONFIRMED (signed off by the clock): the player's result is refused", async () => {
      await prisma.event.update({ where: { id: eventId }, data: { scoreApproval: "players" } });
      expect(await door.send("A", "3&2")).toBeNull();
      const scoredAt = (await prisma.match.findUniqueOrThrow({ where: { id: matchId } })).scoredAt;
      expect(scoredAt, "CONTROL: the result was stamped as scored").not.toBeNull();
      await prisma.match.update({ where: { id: matchId }, data: { scoredAt: new Date(scoredAt!.getTime() - 25 * 60 * 60 * 1000) } });
      expect(await effectiveNow(), "CONTROL: the row reads as signed off by the clock").toBe("auto-confirmed");
      const before = await snapshot();
      expect(await door.send("B", "1 up"), "a player's result undid an auto-confirmed result").toBe(KEPT_MATCH_SETTLED_REFUSAL);
      expect(await snapshot()).toEqual(before);
    });
  });
}

/**
 * THE STAFF CARD'S RETRY (QA gate 1575/1578, 8 Dec 2026, TOP finding 1). Score entry (`ScoreEntryClient`) sends a
 * starting card with every save, and its queue sends again after no signal. A dispute or a concession leaves the
 * holes as they were, so the starting card still matches and the retry used to write: the dispute or the concession
 * gone, back to pending. Pressed as the committee presses it — signed in as the organizer, through `saveMatchHoles`
 * with the card it started from.
 */
describe("the staff card (saveMatchHoles with a starting card)", () => {
  const staffSave = async (holes: HoleResult[], from: HoleResult[], how?: How) => {
    await signIn("org");
    return refusalOf(await saveMatchHoles(matchId, holes, [from], how as never));
  };

  it("CONTROL: into a match still being played, the retry lands", async () => {
    expect(await staffSave(card("A"), card(), { pressedOnSettled: false })).toBeNull();
    expect(await staffSave(card("A", "B"), card("A"), { pressedOnSettled: false })).toBeNull();
    expect(await holesNow()).toEqual(card("A", "B"));
  });

  it("DISPUTED: a retry nobody pressed is refused in words and the dispute stays", async () => {
    expect(await staffSave(card("A", "B"), card(), { pressedOnSettled: false })).toBeNull();
    await signIn("bram");
    expect(await disputeMatch(matchId)).toEqual({ ok: true });
    const before = await snapshot();
    expect(before.scoreStatus, "CONTROL: the dispute was recorded").toBe("disputed");

    expect(await staffSave(card("A", "B", "A"), card("A", "B"), { pressedOnSettled: false }), "the staff card's retry was written over a dispute").toBe(
      KEPT_MATCH_SETTLED_REFUSAL,
    );
    expect(await staffSave(card("A", "B", "A"), card("A", "B")), "a staff save with no word of a press").toBe(KEPT_MATCH_SETTLED_REFUSAL);
    expect(await snapshot()).toEqual(before);
  });

  it("CONCEDED: a retry nobody pressed is refused in words and the concession stands", async () => {
    expect(await staffSave(card("A"), card(), { pressedOnSettled: false })).toBeNull();
    expect(await forfeitMatch(matchId, p.bram)).toEqual({ ok: true });
    const before = await snapshot();
    expect(before.forfeitedBy, "CONTROL: the concession was recorded").toBe(p.bram);

    expect(await staffSave(card("A", "A"), card("A"), { pressedOnSettled: false }), "the staff card's retry was written over a concession").toBe(
      KEPT_MATCH_SETTLED_REFUSAL,
    );
    expect(await snapshot()).toEqual(before);
  });

  it("the committee PRESSING on the disputed card resolves it: it lands, back through approval", async () => {
    expect(await staffSave(card("A", "B"), card(), { pressedOnSettled: false })).toBeNull();
    await signIn("bram");
    expect(await disputeMatch(matchId)).toEqual({ ok: true });

    expect(await staffSave(card("A", "A"), card("A", "B"), { pressedOnSettled: true })).toBeNull();
    const after = await snapshot();
    expect(JSON.parse(after.holes)).toEqual(card("A", "A"));
    expect(after.scoreStatus).toBe("pending");
  });

  it("a PLAYER saving through the same door with a starting card cannot press over a dispute", async () => {
    expect(await staffSave(card("A", "B"), card(), { pressedOnSettled: false })).toBeNull();
    await signIn("bram");
    expect(await disputeMatch(matchId)).toEqual({ ok: true });
    const before = await snapshot();

    await signIn("ailsa");
    // Refused at the sink every player write asks (`mayWriteMatch`, thrown) and by the rule after it (returned).
    const said = await saveMatchHoles(matchId, card("A", "A"), [card("A", "B")], { pressedOnSettled: true }).then(refusalOf, (e: Error) => e.message);
    expect(said, "a player's anchored press undid a dispute").toBe(KEPT_MATCH_SETTLED_REFUSAL);
    expect(await snapshot()).toEqual(before);
  });
});
