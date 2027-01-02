import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * WHO MAY TICK AND UNTICK "THIS ROUND IS FINISHED" ON A CASUAL ROUND, on real rows, with the session the browser would hold
 * (design of 2 Jan 2027, cure 2, step 4; Golf Product Lead: "whoever set the round up ... a friend on the code sees the
 * sentence and no button"). Written before the build, from the design and the rulings.
 *
 * THE RULE: whoever set the round up may finish it and open it again, and so may an assistant of the same round. Nobody else
 * may: a phone that is in by the round code, and a friend signed in as a player of the round, are refused, and a refusal
 * writes nothing. A round is finished only from its own event. What the press asks names only people and holes of the round
 * it was pressed on.
 *
 * HOW IT IS ASKED: nothing is put in place of the sign-in. Each caller signs in as the app signs anybody in (`createSession`,
 * `setActiveEvent`), a code phone holds only what `/play` gives it, and the event on screen is said in the header the
 * browser sends. Each row reads the round whole before and after (`whole`): the finished mark, every card and the match,
 * every line of the record, and every payment row. A refusal leaves all of it as it was.
 *
 * THE ROUNDS: casual matches of two on gross stroke cards with $9.00 skins each, par 4, everybody scratch. Holes 1 to 10 won
 * in turn, the first player the odd ones, who then wins 11 to 15: won 5 and 3, skins 10 to 5, nobody scoring 16 to 18.
 * By hand, finished: pot 18.00 over 15 skins is 1.20; the first player 12.00 less 9.00, +3.00; the second 6.00 less 9.00,
 * -3.00. In the two rows about the question one player has no score on holes the other has scored.
 *
 * TourneyHQ calculates and records money. It never moves it.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/who-may-finish-a-casual-round.audit.test.ts
 */
const jar = vi.hoisted(() => new Map<string, string>());
const screen = vi.hoisted(() => ({ shows: null as string | null }));
const phone = vi.hoisted(() => ({ play: null as { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null }));
// The suite answers "which event is on screen" for every other audit (`vitest.audit.setup.ts`); these rows ask it for real.
vi.unmock("@/lib/services/shown-event-header");
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(screen.shows === null ? {} : { "x-shown-event": screen.shows }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => phone.play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

import { PrismaClient } from "@prisma/client";
import { setRoundClosed } from "@/app/actions/tournament";
import { createSession, setActiveEvent } from "@/lib/auth";
import { OTHER_EVENT_WORDS, isOtherEventError } from "@/lib/domain/shown-event";
import { roundMoneyFor } from "@/lib/services/expenses";
import { moneyClub, WHO, type MoneyEvent, type Who } from "./money-fixture";

const TAG = "zz-who-may-finish";
const prisma = new PrismaClient();
const club = moneyClub(prisma, TAG);
const LONG = 90_000;

/** The people who sign in: two who each set a round up, and one who is an assistant where a row says so. Invented. */
const PEOPLE = { hostX: "zz Rowan Ashby", hostY: "zz Imre Vane", assistant: "zz Odile Marsh" } as const;
type Person = keyof typeof PEOPLE;
const addressOf = (person: Person) => `${TAG}.${person.toLowerCase()}@example.invalid`;
const userIds: Partial<Record<Person, string>> = {};

async function scrub(): Promise<void> {
  await club.scrub();
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}
beforeAll(async () => {
  await scrub();
  await club.open();
  for (const person of Object.keys(PEOPLE) as Person[]) {
    userIds[person] = (await prisma.user.create({ data: { email: addressOf(person), name: PEOPLE[person], password: "x", emailVerifiedAt: new Date() }, select: { id: true } })).id;
  }
}, 60_000);
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);
beforeEach(() => {
  jar.clear();
  screen.shows = null;
  phone.play = null;
});

const AFTER_15 = "ABABABABABAAAAA...";
const FIRST = "343434343433333...";
const SECOND = "434343434344444...";
const withHoles = (card: string, holes: readonly number[], as: string) => [...card].map((cell, i) => (holes.includes(i + 1) ? as : cell)).join("");
const cells = (card: string): (number | null)[] => [...card].map((hole) => (hole === "." ? null : Number(hole)));

interface Round {
  e: MoneyEvent;
  stageId: string;
  matchId: string;
  /** The friend: the second player, with a sign-in of their own and a player's seat. */
  friendUserId: string;
  friend: Who;
}

/** A casual match set up by `host`, who plays in it as the first of the pair under their own address; the second is a friend. */
async function casualRound(host: Person, pair: readonly [Who, Who] = ["Ann", "Bea"], cards: { first: string; second: string } = { first: FIRST, second: SECOND }): Promise<Round> {
  const e = await club.event({ shape: "match" });
  await prisma.player.deleteMany({ where: { id: { in: WHO.filter((w) => !pair.includes(w)).map((w) => e.id[w]) } } });
  // The maker's seat first, as `createMatch` gives it; then their own entry under the same address.
  await prisma.account.create({ data: { eventId: e.eventId, email: addressOf(host), name: PEOPLE[host], role: "admin" } });
  await prisma.player.update({ where: { id: e.id[pair[0]] }, data: { email: addressOf(host) } });
  const friendUserId = (await prisma.user.create({ data: { email: e.email(pair[1]), name: `zz friend ${pair[1]}`, password: "x", emailVerifiedAt: new Date() }, select: { id: true } })).id;
  await prisma.account.create({ data: { eventId: e.eventId, email: e.email(pair[1]), name: `${TAG} ${pair[1]}`, role: "player" } });
  const { stageId, matchIds } = await e.singles([[pair[0], pair[1], AFTER_15]], { scoreInput: "gross-cards" });
  for (const [slot, card] of [["A", cards.first], ["B", cards.second]] as const) {
    await prisma.matchScorecard.create({ data: { eventId: e.eventId, matchId: matchIds[0], slot, strokes: JSON.stringify(cells(card)) } });
  }
  await prisma.skinsPot.create({
    data: { eventId: e.eventId, stageId, net: false, scope: "full", groupKey: "", buyInCents: 900, entrants: { create: pair.map((w) => ({ playerId: e.id[w], confirmed: true })) } },
  });
  return { e, stageId, matchId: matchIds[0], friendUserId, friend: pair[1] };
}

/** Signed in as the app signs anybody in, with this event open. */
async function signedIn(userId: string | undefined, eventId: string): Promise<void> {
  jar.clear();
  phone.play = null;
  expect(await createSession(userId ?? ""), "fixture: the sign-in was not given").toBe(true);
  await setActiveEvent(eventId);
}
/** A phone that is in by the round code and nothing else. */
function onTheCode(r: Round): void {
  jar.clear();
  phone.play = { eventId: r.e.eventId, stageId: r.stageId, playerId: r.e.id[r.friend], playerName: `${TAG} ${r.friend}`, roundLabel: "Round 1" };
}

/** Everything of the round a tick, an untick or a refused press could move. */
async function whole(r: Round): Promise<string> {
  const [stage, match, cards, record, payments] = await Promise.all([
    prisma.stage.findUniqueOrThrow({ where: { id: r.stageId }, select: { closedAt: true } }),
    prisma.match.findUniqueOrThrow({ where: { id: r.matchId } }),
    prisma.matchScorecard.findMany({ where: { matchId: r.matchId }, orderBy: { slot: "asc" } }),
    prisma.auditLog.findMany({ where: { eventId: r.e.eventId }, orderBy: { id: "asc" } }),
    prisma.settlement.findMany({ where: { eventId: r.e.eventId }, orderBy: { id: "asc" } }),
  ]);
  return JSON.stringify({ stage, match, cards, record, payments });
}
const finishedAt = async (r: Round) => (await prisma.stage.findUniqueOrThrow({ where: { id: r.stageId }, select: { closedAt: true } })).closedAt;

const TAKEN = "THE PRESS WAS TAKEN";
/** What a press answered, in words: its refusal, said or thrown; its question; or that it was taken. */
async function answerOf(press: () => ReturnType<typeof setRoundClosed>): Promise<string> {
  try {
    const answer = await press();
    return answer.ok ? TAKEN : (answer.error ?? "refused with no words");
  } catch (e) {
    return isOtherEventError(e) ? OTHER_EVENT_WORDS : `thrown: ${e instanceof Error ? e.message : String(e)}`;
  }
}
/** No name of the fixture, no mark of it, and no number: so no hole and no amount. */
const NAMES_NOBODY = /zz|Ann|Bea|Cat|Dot|\d/;

/** Both presses, by somebody who may not make them: each refused, in words that name nobody, and the round as it was. */
async function neitherPressIsTaken(r: Round, who: string): Promise<void> {
  const before = await whole(r);
  for (const [press, shut] of [["the tick", true], ["the untick", false]] as const) {
    const said = await answerOf(() => setRoundClosed(r.stageId, shut, true));
    expect(said, `${who}: ${press} was taken`).not.toBe(TAKEN);
    expect(said, `${who}: the refusal of ${press} names somebody, a hole or an amount`).not.toMatch(NAMES_NOBODY);
    expect(await whole(r), `${who}: the refused ${press} wrote something`).toBe(before);
  }
}

describe("CONTROL: whoever set the round up", () => {
  it("ticks it on even holes in one press and unticks it in one press, and each is written to the record under their name", async () => {
    const r = await casualRound("hostX");
    await signedIn(userIds.hostX, r.e.eventId);
    expect(await answerOf(() => setRoundClosed(r.stageId, true)), "the host's tick").toBe(TAKEN);
    expect(await finishedAt(r)).not.toBeNull();
    expect(await answerOf(() => setRoundClosed(r.stageId, false)), "the host's untick").toBe(TAKEN);
    expect(await finishedAt(r)).toBeNull();
    const lines = await prisma.auditLog.findMany({ where: { eventId: r.e.eventId, action: "round-closed" }, orderBy: { createdAt: "asc" } });
    expect(lines.map((line) => [line.detail.split(" ")[0], line.actor])).toEqual([["Closed", PEOPLE.hostX], ["Re-opened", PEOPLE.hostX]]);
  }, LONG);
});

describe("a phone that is in by the round code", () => {
  it("is refused the tick and the untick on an open round, and nothing is written", async () => {
    const r = await casualRound("hostX");
    onTheCode(r);
    await neitherPressIsTaken(r, "a phone on the round code, the round open");
  }, LONG);

  it("is refused both on a finished round, and nothing is written", async () => {
    const r = await casualRound("hostX");
    await signedIn(userIds.hostX, r.e.eventId);
    expect(await answerOf(() => setRoundClosed(r.stageId, true)), "fixture: the host's tick").toBe(TAKEN);
    onTheCode(r);
    await neitherPressIsTaken(r, "a phone on the round code, the round finished");
  }, LONG);
});

describe("a friend signed in as a player of the round", () => {
  it("is refused the tick and the untick, open or finished, and nothing is written", async () => {
    const r = await casualRound("hostX");
    await signedIn(r.friendUserId, r.e.eventId);
    await neitherPressIsTaken(r, "a signed-in friend, the round open");
    await signedIn(userIds.hostX, r.e.eventId);
    expect(await answerOf(() => setRoundClosed(r.stageId, true)), "fixture: the host's tick").toBe(TAKEN);
    await signedIn(r.friendUserId, r.e.eventId);
    await neitherPressIsTaken(r, "a signed-in friend, the round finished");
  }, LONG);
});

describe("after the host has unticked it", () => {
  it("the code phone and the signed-in friend are still refused both presses, and nothing is written", async () => {
    const r = await casualRound("hostX");
    await signedIn(userIds.hostX, r.e.eventId);
    expect(await answerOf(() => setRoundClosed(r.stageId, true)), "fixture: the host's tick").toBe(TAKEN);
    expect(await answerOf(() => setRoundClosed(r.stageId, false)), "fixture: the host's untick").toBe(TAKEN);
    onTheCode(r);
    await neitherPressIsTaken(r, "a phone on the round code, after the untick");
    await signedIn(r.friendUserId, r.e.eventId);
    await neitherPressIsTaken(r, "a signed-in friend, after the untick");
  }, LONG);
});

describe("a round is finished only from its own event", () => {
  it("somebody who set two rounds up, with one open in the browser, does not finish the other from it: the round is said not to be in this one, and it is as it was", async () => {
    const a = await casualRound("hostX");
    const b = await casualRound("hostX");
    await signedIn(userIds.hostX, a.e.eventId);
    const before = await whole(b);
    const said = await answerOf(() => setRoundClosed(b.stageId, true, true));
    expect(said).toBe("That round isn't in this tournament.");
    expect(await whole(b), "the other round was written to").toBe(before);
    expect(await finishedAt(a), "the round that is open in the browser was finished in its place").toBeNull();
  }, LONG);

  it("the same press from a screen that shows the other round is told that another event is open, and neither round is written to", async () => {
    const a = await casualRound("hostX");
    const b = await casualRound("hostX");
    await signedIn(userIds.hostX, a.e.eventId);
    screen.shows = b.e.eventId;
    const before = [await whole(a), await whole(b)];
    const said = await answerOf(() => setRoundClosed(b.stageId, true, true));
    expect(said).toBe(OTHER_EVENT_WORDS);
    expect(said).not.toMatch(NAMES_NOBODY);
    expect([await whole(a), await whole(b)], "a round was written to").toEqual(before);
  }, LONG);

  it("a round somebody else set up is answered exactly as a round that does not exist, and it is as it was", async () => {
    const mine = await casualRound("hostX");
    const theirs = await casualRound("hostY");
    await signedIn(userIds.hostX, mine.e.eventId);
    const before = await whole(theirs);
    const forTheirs = [await answerOf(() => setRoundClosed(theirs.stageId, true, true)), await answerOf(() => setRoundClosed(theirs.stageId, false))];
    const forNone = [await answerOf(() => setRoundClosed("zz-no-such-round", true, true)), await answerOf(() => setRoundClosed("zz-no-such-round", false))];
    expect(forTheirs).toEqual(forNone);
    expect(forTheirs).not.toContain(TAKEN);
    for (const said of forTheirs) expect(said).not.toMatch(NAMES_NOBODY);
    expect(await whole(theirs), "somebody else's round was written to").toBe(before);
    expect(await finishedAt(mine), "the caller's own round was finished in its place").toBeNull();
  }, LONG);
});

describe("an assistant of the round", () => {
  it("may tick it and untick it: the rule, stated on purpose", async () => {
    const r = await casualRound("hostX");
    await prisma.account.create({ data: { eventId: r.e.eventId, email: addressOf("assistant"), name: PEOPLE.assistant, role: "assistant" } });
    await signedIn(userIds.assistant, r.e.eventId);
    expect(await answerOf(() => setRoundClosed(r.stageId, true)), "the assistant's tick").toBe(TAKEN);
    expect(await finishedAt(r)).not.toBeNull();
    expect(await answerOf(() => setRoundClosed(r.stageId, false)), "the assistant's untick").toBe(TAKEN);
    expect(await finishedAt(r)).toBeNull();
  }, LONG);
});

describe("what the press asks", () => {
  it("names only people and holes of the round it was pressed on, where another round has uneven holes of its own", async () => {
    // X: Bea has no score on 16 to 18, where Ann has. Y, somebody else's: Dot has no score on the 5th, where Cat has.
    const x = await casualRound("hostX", ["Ann", "Bea"], { first: withHoles(FIRST, [16, 17, 18], "4"), second: SECOND });
    const y = await casualRound("hostY", ["Cat", "Dot"], { first: FIRST, second: withHoles(SECOND, [5], ".") });
    await signedIn(userIds.hostX, x.e.eventId);
    const beforeY = await whole(y);
    const answer = await setRoundClosed(x.stageId, true);
    expect([answer.ok, answer.needsUnsignedConfirm], `the press on uneven holes did not ask: ${JSON.stringify(answer)}`).toEqual([false, true]);
    const asked = answer.error ?? "";
    expect(asked, "the question does not name the player of this round who has no score").toContain("Bea");
    expect(asked, "the question names a player or a hole of another round").not.toMatch(/Cat|Dot|\b5\b/);
    expect(await finishedAt(x), "the round was finished by a press that only asked").toBeNull();
    expect(await whole(y), "the other round was written to").toBe(beforeY);
  }, LONG);
});

describe("a payment recorded on a finished round, then the untick and the tick again on the same cards", () => {
  it("the payment row is the row it was, the record holds Closed, Re-opened and Closed under the host's name, and the figure is the same", async () => {
    const r = await casualRound("hostX");
    await signedIn(userIds.hostX, r.e.eventId);
    const figure = async () => {
      const row = (await roundMoneyFor(r.e.eventId, addressOf("hostX"))).rounds.find((round) => round.stageId === r.stageId);
      return (row?.standing ?? []).filter((s) => s.netCents !== 0).map((s) => s.netCents).sort((a, b) => a - b);
    };
    expect(await answerOf(() => setRoundClosed(r.stageId, true)), "fixture: the host's tick").toBe(TAKEN);
    const first = await figure();
    expect(first, "by hand: 18.00 over 15 skins is 1.20, so +3.00 and -3.00").toEqual([-300, 300]);
    // Bea's $3.00 to Ann, as recorded against the $3.00 that was owed.
    await prisma.settlement.create({ data: { eventId: r.e.eventId, fromPlayerId: r.e.id.Bea, toPlayerId: r.e.id.Ann, cents: 300, owedCents: 300, recordedBy: "zz" } });
    const payments = () => prisma.settlement.findMany({ where: { eventId: r.e.eventId }, orderBy: { id: "asc" } });
    const paid = JSON.stringify(await payments());

    expect(await answerOf(() => setRoundClosed(r.stageId, false)), "the host's untick").toBe(TAKEN);
    expect(JSON.stringify(await payments()), "the untick changed a payment row").toBe(paid);
    expect(await answerOf(() => setRoundClosed(r.stageId, true)), "the host's second tick").toBe(TAKEN);
    expect(JSON.stringify(await payments()), "the second tick changed a payment row").toBe(paid);
    expect(await figure(), "the figure of the second finish is not the figure the payment was made on").toEqual(first);

    const lines = await prisma.auditLog.findMany({ where: { eventId: r.e.eventId, action: "round-closed" }, orderBy: { createdAt: "asc" } });
    expect(lines.map((line) => [line.detail.split(" ")[0], line.actor])).toEqual([
      ["Closed", PEOPLE.hostX],
      ["Re-opened", PEOPLE.hostX],
      ["Closed", PEOPLE.hostX],
    ]);
  }, LONG);
});
