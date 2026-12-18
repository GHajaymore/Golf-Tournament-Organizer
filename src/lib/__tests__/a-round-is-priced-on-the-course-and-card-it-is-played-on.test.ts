import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A ROUND IS PRICED ON THE COURSE AND THE CARD IT IS PLAYED ON (H13-1, H13-3, H13-4, 18 Dec 2026).
 *
 * Rules of Handicapping 6.1a: Course Handicap = Index x Slope / 113 + (Course Rating - par), of the tees PLAYED and the par
 * the holes are scored against. The board asked the right card for the par of each hole and the club's library for the par
 * of the handicap, and a round away at a course with no tees on file took the home course's slope.
 *
 * ON PAPER, the allowance 100 per cent:
 *   12.4 off 70.1/125, par 71: 12.4 x 125/113 = 13.717, less 0.9, is 12.817: plays off 13. On par 73, 10.817: 11.
 *   12.4 off 75.6/134, par 73: 12.4 x 134/113 = 14.704, plus 2.6, is 17.304: plays off 17.
 *   12.4 with no rating to convert by is 12.4: plays off 12. The home tees, 74.5/142 par 70, would give 20.082: 20.
 */
const fake = await vi.hoisted(async () => (await import("./a-cup-in-memory")).cupDb());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const { PAR70, PAR71, PAR73, addCourse, addPlayer, addTee, card, ownCard, setUpMedal } = await import("./a-course-in-memory");
const { loadEventStateUncached } = await import("@/lib/services/tournament");
const { roundHandicapsFor } = await import("@/lib/services/round-handicap");

/** What the board plays P off, and what the round's handicap list says. */
async function playsOff() {
  const board = (await loadEventStateUncached("e"))!.strokeHandicapFor("P", "s");
  const list = (await roundHandicapsFor("e", "s")).find((r) => r.playerId === "P")!.playing;
  return { board, list };
}
const event = () => fake.db.Event[0];
beforeEach(() => setUpMedal(fake));

describe("a round away at another course (H13-1)", () => {
  const away = (rated: boolean) => {
    event().courseId = "home";
    addCourse(fake, "home", card(PAR70));
    addTee(fake, "home-white", "home", { courseRating: 74.5, slopeRating: 142, par: 70 });
    addCourse(fake, "away", card(PAR71));
    if (rated) addTee(fake, "away-white", "away", { courseRating: 70.1, slopeRating: 125, par: 71 });
    fake.db.Stage[0].courseId = "away";
    addPlayer(fake, "P", { handicap: 12.4 });
  };

  it("with no tees on file there, the index stands: 12, never the home course's 20", async () => {
    away(false);
    expect(await playsOff()).toEqual({ board: 12, list: 12 });
  });

  /**
   * The tees he was given are the home course's, and a rating converts only the tees PLAYED (6.1a): 12.4 stands, 12.
   * Off them it would be 12.4 x 142/113 = 15.582, plus 4.5, is 20.082: 20.
   */
  it.each([
    ["his own", () => Object.assign(fake.db.Player[0], { teeId: "home-white" })],
    [
      "his flight's",
      () => {
        fake.add("Group", { id: "g", eventId: "e", name: "zz A", position: 0, teeId: "home-white" });
        Object.assign(fake.db.Player[0], { groupId: "g" });
      },
    ],
  ])("with no tees on file there, and %s tees the home course's: 12, not 20", async (_, given) => {
    away(false);
    given();
    expect(await playsOff()).toEqual({ board: 12, list: 12 });
  });

  it("with its tees on file, they price it: 13", async () => {
    away(true);
    expect(await playsOff()).toEqual({ board: 13, list: 13 });
  });
});

describe("a tournament scored on its own copy of the card", () => {
  const kept = (clubs: number[]) => {
    Object.assign(event(), { courseId: null, ...ownCard(PAR71) });
    addCourse(fake, "home", card(clubs));
    addTee(fake, "white", "home", { courseRating: 70.1, slopeRating: 125, par: 71 });
    addPlayer(fake, "P", { handicap: 12.4 });
  };

  it.each([["corrected to par 73 since", PAR73], ["still par 71", PAR71]])("the old card kept, par 71, the club's %s: 13 (H13-3)", async (_, clubs) => {
    kept(clubs);
    expect(await playsOff()).toEqual({ board: 13, list: 13 });
  });

  it.each([["has no card", false], ["has the same card", true]])("a par 73 typed for the tournament, where the club's course %s: 17 (H13-4)", async (_, itsOwn) => {
    Object.assign(event(), { courseId: "home", ...ownCard(PAR73) });
    addCourse(fake, "home", itsOwn ? card(PAR73) : {});
    addTee(fake, "red", "home", { courseRating: 75.6, slopeRating: 134, par: 0 });
    addPlayer(fake, "P", { handicap: 12.4, gender: "female" });
    expect(await playsOff()).toEqual({ board: 17, list: 17 });
  });
});
