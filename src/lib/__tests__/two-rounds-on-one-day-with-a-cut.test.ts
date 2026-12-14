import { beforeEach, describe, expect, it, vi } from "vitest";
import { clubToday } from "@/lib/domain/club-clock";
import { cutFixture, round, SECRETARY, through } from "./cut-fixture";

/**
 * A 36-HOLE DAY WITH A CUT AT LUNCH (14 Dec 2026): where two changes meet, each tested alone. Which round of the day is on
 * (`domain/current-round.ts`) is worked out near the top of the loader, and asks whether a cut was made; who is in a round a
 * cut was made into (`domain/cut-field.ts`) was worked out further down. Put together as each was written, every event with two
 * rounds on one day threw "Cannot access 'cutFields' before initialization", and the type check said nothing.
 *
 * AND ROUND 1 OPENED AGAIN FOR A CORRECTION while Round 2 is out. A player who missed the cut was told so. Asked "has the cut
 * been made", the answer is no while Round 1 is open, so Round 2 was everybody's and his phone opened on it.
 *
 * Six players: g1 68, g2 70, g3 71 | g4 75, g5 76, g6 80, and the top 3 play the afternoon.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const who = vi.hoisted(() => ({ session: null as unknown }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session, setActiveEvent: async () => {} }));
vi.mock("@/lib/services/push", async (real) => ({ ...(await real<object>()), sendPushTo: async () => {} }));

const { setRoundClosed } = await import("@/app/actions/tournament");
const { loadEventState } = await import("@/lib/services/tournament");
const { meFor } = await import("@/lib/services/me");

const F = cutFixture(fake);
const ZONE = "Pacific/Auckland";
const MORNING: Record<string, number> = { g1: 68, g2: 70, g3: 71, g4: 75, g5: 76, g6: 80 };

/** Both rounds today at the club, nothing scored. */
beforeEach(() => {
  who.session = SECRETARY;
  const playedOn = clubToday(ZONE);
  F.base({ startOn: playedOn, endOn: playedOn });
  F.set("Organization", "o", { timeZone: ZONE });
  F.stage("r1", 0, { playedOn });
  F.stage("r2", 1, { playedOn, cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 3, cutTies: "ties" });
  Object.keys(MORNING).forEach((p, i) => F.player(p, i + 1));
});

const state = async () => (await loadEventState("e"))!;
/** The round the desk's Score entry, the boards, and this player's own screens are on. */
const desk = async () => {
  const s = await state();
  return [s.activeStage?.id, s.boardStage?.id];
};
const phone = async (id: string) => {
  const me = await meFor(await state(), `${id}@example.invalid`);
  return { round: me.round?.stageId, cutOut: me.round?.cutOut, onward: me.otherCards.onward?.stageId ?? "" };
};
const morningIn = () => Object.entries(MORNING).forEach(([p, total]) => F.card("r1", p, round(total)));
/** Round 1 finished, its cut made, and two of the three who got through have a hole of Round 2 in. */
const afternoon = async () => {
  morningIn();
  expect(await setRoundClosed("r1", true, true)).toEqual({ ok: true });
  expect(F.holders("r2")).toEqual(["g1", "g2", "g3"]);
  for (const p of ["g1", "g2"]) F.card("r2", p, through(72, 1), "entered");
};

describe("two rounds on one day, and a cut between them", () => {
  it("nothing scored: every screen opens, on Round 1", async () => {
    expect(await desk()).toEqual(["r1", "r1"]);
    expect(await phone("g1")).toMatchObject({ round: "r1", cutOut: "" });
  });

  it("every card in and the cut not made: still Round 1, and nobody is sent on", async () => {
    morningIn();
    expect(await desk()).toEqual(["r1", "r1"]);
    expect((await state()).fieldWaits("r2"), "nobody knows yet who plays it").toBe(true);
    expect((await phone("g1")).round).toBe("r1");
  });

  it("the cut made: Round 2, which is the three's and not the others'", async () => {
    await afternoon();
    expect(await desk()).toEqual(["r2", "r2"]);
    const s = await state();
    expect(Object.keys(MORNING).filter((p) => s.partOf("r2", p).his)).toEqual(["g1", "g2", "g3"]);
    expect(s.boardProgress).toMatchObject({ started: 2, total: 3 });
    expect(await phone("g3")).toMatchObject({ round: "r2", cutOut: "" });
    expect(await phone("g4")).toMatchObject({ cutOut: "Round 1" });
  });

  it("Round 1 opened again for a correction while Round 2 is out: who missed the cut is not sent to Round 2", async () => {
    await afternoon();
    expect(await setRoundClosed("r1", false)).toEqual({ ok: true });
    const s = await state();
    expect(s.cutMade("r2"), "CONTROL: the cut is open again").toBe(false);
    expect(s.fieldWaits("r2"), "CONTROL: and Round 2 does not wait for it, its field is out").toBe(false);
    expect(Object.keys(MORNING).filter((p) => s.partOf("r2", p).his)).toEqual(["g1", "g2", "g3"]);
    expect(await phone("g4"), "his own morning card, and no afternoon offered").toEqual({ round: "r1", cutOut: "", onward: "" });
    // CONTROL: the three stay on the round they are playing, the one who has not started it too. So does the desk.
    expect([(await phone("g1")).round, (await phone("g3")).round]).toEqual(["r2", "r2"]);
    expect(await desk()).toEqual(["r2", "r2"]);
  });

  it("opened again with only one of the three out: he keeps his Round 2 card, and the desk is on Round 1", async () => {
    morningIn();
    expect(await setRoundClosed("r1", true, true)).toEqual({ ok: true });
    F.card("r2", "g1", through(72, 1), "entered");
    expect(await setRoundClosed("r1", false)).toEqual({ ok: true });
    const s = await state();
    expect(s.fieldWaits("r2"), "they were told who is in it").toBe(false);
    expect([(await phone("g1")).round, (await phone("g3")).round]).toEqual(["r2", "r2"]);
    const asked = await meFor(s, "g1@example.invalid", { asked: "r2" });
    expect(asked.round?.stageId, "My card, at the address he is on").toBe("r2");
    expect(await phone("g4")).toEqual({ round: "r1", cutOut: "", onward: "" });
    expect(await desk()).toEqual(["r1", "r1"]);
  });
});
