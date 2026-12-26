import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * A FINAL RESULT KEEPS ONLY THE NINES THE FORM ASKED FOR (Security SHOULD 1 on #1659, 9 Dec 2026).
 *
 * The Final result forms ask who won each nine only where a Nassau reads the match (`ninesAskedFor`: a Nassau side
 * game with a stake on the round, or the tournament's league points counted in Nassau, over eighteen holes). The door
 * itself is a "use server" export, so a direct call can send nines anyway. Kept, they would sit unread until somebody
 * added a Nassau to the round, and then pay as "given". So the one writer, `finalResultWrite`, asks the same question
 * and stores no nines where it is not asked. The database is a stand-in: the round's side games and the event's
 * league points, as each case sets them. Invented sides: zz-Ann (A), zz-Bea (B).
 */

const db = vi.hoisted(() => ({
  games: [] as Array<{ kind: string; stageId: string; buyInCents: number; stakeNote: string }>,
  leaguePoints: "match",
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    sideGame: { findMany: async () => db.games },
    event: { findUnique: async () => ({ leaguePoints: db.leaguePoints }) },
    player: {
      findMany: async () => [
        { id: "zz-a", name: "zz-Ann" },
        { id: "zz-b", name: "zz-Bea" },
      ],
    },
    team: {
      findMany: async () => [
        { id: "zz-t1", name: "zz-Ann & zz-Cat" },
        { id: "zz-t2", name: "zz-Bea & zz-Dot" },
      ],
    },
  },
}));

import { finalResultWrite } from "@/lib/services/final-result";

const match = {
  eventId: "zz-e",
  stageId: "zz-s",
  holes: JSON.stringify(new Array(18).fill(null)),
  playerAId: "zz-a",
  playerBId: "zz-b",
  teamAId: "",
  teamBId: "",
};

async function stored(nines: { front?: unknown; back?: unknown }) {
  const r = await finalResultWrite({ match, winner: "A", margin: "2 UP", total: 18, nines });
  if (!r.ok) throw new Error(r.error);
  const mark = JSON.parse(r.resultOnly) as { front: unknown; back: unknown };
  return { front: mark.front, back: mark.back, nines: r.nines };
}

beforeEach(() => {
  db.games = [];
  db.leaguePoints = "match";
});

describe("finalResultWrite stores the nines only where a Nassau reads the match", () => {
  it("no Nassau on the round and match points: nines sent are NOT stored, and the result still saves", async () => {
    expect(await stored({ front: "B", back: "A" })).toEqual({ front: null, back: null, nines: { front: null, back: null } });
  });

  it("a Nassau side game with a stake on this round: the nines sent are stored", async () => {
    db.games = [{ kind: "nassau", stageId: "zz-s", buyInCents: 1000, stakeNote: "" }];
    expect(await stored({ front: "B", back: "A" })).toEqual({ front: "B", back: "A", nines: { front: "B", back: "A" } });
  });

  it("league points counted in Nassau: the nines sent are stored", async () => {
    db.leaguePoints = "nassau";
    expect(await stored({ front: "B", back: "A" })).toEqual({ front: "B", back: "A", nines: { front: "B", back: "A" } });
  });

  it("a 1 UP match whose winner is given both nines is refused in words, and 2 UP is stored", async () => {
    // Two nines won are two up at least (the Golf Pro's row 9, 25 Dec 2026).
    db.leaguePoints = "nassau";
    const door = (margin: string) => finalResultWrite({ match, winner: "A", margin, total: 18, nines: { front: "A", back: "A" } });
    expect(await door("1 UP")).toEqual({
      ok: false,
      error: "zz-Ann can't win both nines and the match by only 1 up. Check the three results. If the match was conceded, the organizer records it under Not played out on Score entry.",
    });
    expect(await door("2 UP")).toMatchObject({ ok: true, nines: { front: "A", back: "A" } });
  });

  it("the same of a match of pairs is refused without the last sentence: Score entry has no Not played out for one", async () => {
    db.leaguePoints = "nassau";
    const pairs = { ...match, playerAId: "", playerBId: "", teamAId: "zz-t1", teamBId: "zz-t2" };
    expect(await finalResultWrite({ match: pairs, winner: "A", margin: "1 UP", total: 18, nines: { front: "A", back: "A" } })).toEqual({
      ok: false,
      error: "zz-Ann & zz-Cat can't win both nines and the match by only 1 up. Check the three results.",
    });
  });

  it("a Nassau on ANOTHER round reads nothing here: not stored", async () => {
    db.games = [{ kind: "nassau", stageId: "zz-other", buyInCents: 1000, stakeNote: "" }];
    expect((await stored({ front: "B", back: "A" })).nines).toEqual({ front: null, back: null });
  });
});
