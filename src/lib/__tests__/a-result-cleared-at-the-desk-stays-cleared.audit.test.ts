import "dotenv/config";
import { createElement, type ReactElement } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { EntryMatch } from "@/components/ScoreEntryClient";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * A RESULT TAKEN OFF BY CLEAR STAYS OFF, ON REAL ROWS (19 Dec 2026).
 *
 * The real score entry screen pressed against the real actions and the real database. Only the signal is made up: a save with no
 * signal never leaves the phone, and one with its answer lost is done at the club and heard of as a failure.
 *
 * The club holds a Final result. Clear gets there, and its answer is lost. A stroke typed over the result, or a hole tapped over
 * it, before that Clear or after it, does not get through, and with the signal back it is taken off again. Nobody has entered a
 * result, so the club has none. What another desk's Clear does to a result this one still shows is `a-cleared-result-stays-cleared.audit.test.ts`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-result-cleared-at-the-desk-stays-cleared.audit.test.ts
 */
const TAG = "ZZ-AUDIT-STAYSCLEARED";
const signal = vi.hoisted(() => ({ next: [] as ("none" | "answer lost")[], out: 0, done: [] as string[] }));
const session = vi.hoisted(() => ({ email: "zz-audit-stayscleared.desk@example.invalid", name: "Zz desk", eventId: "", role: "admin", viewRole: "admin" }));
const drawn = vi.hoisted(() => ({ onSet: null as null | ((id: string, hole: number, v: number | null) => void) }));
vi.mock("@/app/actions/tournament", async (original) => {
  const real = await original<typeof import("@/app/actions/tournament")>();
  const over =
    <A extends unknown[], R>(name: string, action: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      const how = signal.next.shift();
      signal.out += 1;
      try {
        if (how === "none") throw new TypeError("Failed to fetch");
        const answer = await action(...args);
        signal.done.push(name);
        if (how === "answer lost") throw new TypeError("Failed to fetch");
        return answer;
      } finally {
        signal.out -= 1;
      }
    };
  return {
    ...real,
    saveMatchScorecard: over("stroke", real.saveMatchScorecard),
    saveMatchHoles: over("holes", real.saveMatchHoles),
    applyMatchResult: over("result", real.applyMatchResult),
    clearMatch: over("clear", real.clearMatch),
  };
});
vi.mock("@/components/CoursePicker", () => ({ CoursePicker: () => null }));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: { onSet: (id: string, hole: number, v: number | null) => void }) => {
    drawn.onSet = props.onSet;
    return null;
  },
}));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => p.children }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

const { prisma } = await import("@/lib/db");
const { applyMatchResult } = await import("@/app/actions/tournament");
const { ScoreEntryClient } = await import("@/components/ScoreEntryClient");
const { readResultOnly } = await import("@/lib/domain/result-only");

const EMPTY: (number | null)[] = new Array(18).fill(null);
const PARS: number[] = new Array(18).fill(4);
const INDEX = Array.from({ length: 18 }, (_, i) => i + 1);
/** By hand: 3&2 is three up with two to play, so it is over on the 16th and the last two are not played. */
const THREE_AND_TWO = { won: 3, notPlayed: 2 };
let matchId = "";
/** The match's two players, as the page draws them: a Clear or a score names its pair, and one naming any other is refused (`forThisDraw`). */
let pair = { aId: "", bId: "" };

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} day`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${process.pid}`, format: "stroke", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(INDEX),
    },
  });
  const eventId = (session.eventId = event.id);
  const group = await prisma.group.create({ data: { eventId, name: "A", position: 0 } });
  const [ann, bea] = await Promise.all(
    ["ann", "bea"].map((who, i) =>
      prisma.player.create({ data: { eventId, groupId: group.id, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`.toLowerCase(), handicap: 0, seed: i + 1, status: "confirmed" } }),
    ),
  );
  pair = { aId: ann.id, bId: bea.id };
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", lineupPublished: true },
  });
  matchId = (
    await prisma.match.create({ data: { eventId, stageId: stage.id, groupId: group.id, round: 1, playerAId: ann.id, playerBId: bea.id, holes: JSON.stringify(EMPTY) } })
  ).id;
});
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/** The match at the club: how many holes have an answer, and whether it stands there as a Final result. */
const held = async () => {
  const row = await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { holes: true, resultOnly: true } });
  const holes = JSON.parse(row.holes) as HoleResult[];
  return { holes, played: holes.filter((h) => h !== null).length, isAResult: readResultOnly(row) !== null, strokeCards: await prisma.matchScorecard.count({ where: { matchId } }) };
};

describe("a Final result cleared, with a score over it that never got through", () => {
  it.each([
    { what: "stroke", when: "before" }, { what: "stroke", when: "after" }, { what: "hole", when: "before" }, { what: "hole", when: "after" },
  ])("the Clear lands and its answer is lost, with a $what put on $when it and then taken off: the club still has no result", async ({ what, when }) => {
    Object.assign(signal, { next: [], done: [] });
    await prisma.matchScorecard.deleteMany({ where: { matchId } });
    await prisma.match.update({ where: { id: matchId }, data: { holes: JSON.stringify(EMPTY), resultOnly: "", scoreStatus: "pending" } });
    const entered = await applyMatchResult(matchId, "A", "3&2");
    expect(entered.ok, "CONTROL: the app took a Final result").toBe(true);
    const before = await held();
    expect(before, "CONTROL: it is held as one").toMatchObject({ played: 18 - THREE_AND_TWO.notPlayed, isAResult: true, strokeCards: 0 });
    expect(before.holes.filter((h) => h === "A").length - before.holes.filter((h) => h === "B").length).toBe(THREE_AND_TWO.won);

    const onTheDesk: EntryMatch = {
      id: matchId, ...pair, aName: "Ann Zz", bName: "Bea Yy", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1",
      holes: before.holes, resultOnly: { front: null, back: null }, status: "pending", aStrokes: EMPTY, bStrokes: EMPTY,
    };
    const phone = await pressable(createElement("i"));
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    /** Nothing is on its way and the screen has stopped saying so, three looks running: a save that starts another is followed. */
    const settles = async (saving: string) => {
      let quiet = 0;
      for (let i = 0; i < 400; i += 1) {
        await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
        quiet = signal.out === 0 && !phone.text().includes("Saving…") ? quiet + 1 : 0;
        if (quiet === 3) return;
      }
      throw new Error(`TIMEOUT: ${saving} was not answered in 20 s. The screen says: ${phone.text()}`);
    };
    /** On: a 5 on the 1st, or the 1st to Bea. Off: the box emptied, or the same hole pressed again. */
    const score = async (on: boolean) => {
      if (what === "stroke") act(() => drawn.onSet!("A", 0, on ? 5 : null));
      else phone.press(phone.button("Hole 1 to Bea Yy"));
      await settles(on ? `the ${what}` : `taking the ${what} off`);
    };
    const putOnWithNoSignal = async () => {
      const done = [...signal.done];
      signal.next.push("none");
      await score(true);
      expect(signal.done, "CONTROL: it never got through").toEqual(done);
      expect(phone.text(), "CONTROL: it is over the result").not.toContain("3&2");
    };
    try {
      signal.done = [];
      phone.show(createElement(ScoreEntryClient, { pars: PARS, strokeIndex: INDEX, matches: [onTheDesk], format: "Match Play", isStaff: true, scoreInput: what === "stroke" ? "gross-cards" : "hole-results" }));
      await settles("opening the page");
      expect(phone.text(), "CONTROL: the desk shows the result").toContain("3&2");

      if (when === "before") await putOnWithNoSignal();
      expect((await held()).isAResult, "CONTROL: the result still stands").toBe(true);

      signal.next.push("answer lost");
      phone.press(phone.button("Clear"));
      phone.press(phone.button("Clear the match"));
      await settles("Clear");
      expect(signal.done, "CONTROL: the Clear was done").toEqual(["clear"]);
      expect(phone.text(), "CONTROL: and the desk was told nobody can say").toContain("We cannot tell whether that match was cleared.");
      expect(await held(), "CONTROL: the club holds nothing").toMatchObject({ played: 0, isAResult: false, strokeCards: 0 });

      if (when === "after") await putOnWithNoSignal();
      await score(false);
      expect(signal.done.length, "CONTROL: taking it off got through").toBeGreaterThan(1);
      const after = await held();
      expect(
        { resultsWritten: signal.done.filter((name) => name === "result").length, played: after.played, isAResult: after.isAResult },
        `saves done at the club: ${signal.done.join(", ")}. The screen then says: ${phone.text()}`,
      ).toEqual({ resultsWritten: 0, played: 0, isAResult: false });
      expect(phone.text(), "nor is it on the screen").not.toContain("3&2");
    } finally {
      phone.close();
      vi.unstubAllGlobals();
    }
  });
});
