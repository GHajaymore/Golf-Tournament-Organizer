import { describe, it, expect } from "vitest";
import { contestStakeNotOffered, contestStakeRefusal, contestStakeOnRound } from "../shared-ball";
import { GOLF_FORMATS } from "../../formats";
import { readSource } from "../../__tests__/source";

/**
 * CLOSEST TO THE PIN AND THE LONG DRIVE ON A SHARED-BALL ROUND: FREE, NEVER STAKED (P42).
 *
 * At a scramble every player still hits their own tee shot on the par 3, and
 * the committee names whoever finished nearest: a player, for the honour. A
 * stake is money between players on a round the app keeps no per-player money
 * on, so it is refused at the action AND read as nothing at the sink, so a
 * stake that reached such a round another way (the round's format changed
 * after it was set, a copied event) can never settle.
 *
 * Worked from the rule, not from the code: the format catalogue's own `ball`
 * says which rounds are shared-ball, and a contest tied to no round (stage "")
 * is not on one.
 */

const SHARED = ["Foursomes", "Alternate Shot", "Greensomes", "Chapman / Pinehurst", "Scramble", "Texas Scramble"];
const OWN_BALL = ["Stroke Play", "Stableford", "Four-Ball", "Best Ball", "Match Play"];

describe("a contest on a shared-ball round", () => {
  it("ALLOW: a free contest is allowed on every shared-ball format", () => {
    for (const f of SHARED) {
      expect(contestStakeRefusal(f, 0), f).toBeNull();
      expect(contestStakeOnRound(f, 0), f).toBe(0);
    }
  });

  it("REFUSE: a staked one is refused in words that name the format and say what to do", () => {
    for (const f of SHARED) {
      const why = contestStakeRefusal(f, 500);
      expect(why, f).not.toBeNull();
      expect(why).toContain(f);
      expect(why).toContain("can only be free");
      expect(why).toContain("Set the stake to 0");
    }
    // A single cent is a stake.
    expect(contestStakeRefusal("Texas Scramble", 1)).not.toBeNull();
  });

  it("SINK: a stake on a shared-ball round is read as nothing, however it got there", () => {
    for (const f of SHARED) expect(contestStakeOnRound(f, 500), f).toBe(0);
  });

  it("CONTROL: a staked contest on an own-ball round is untouched, at the action and at the sink", () => {
    for (const f of OWN_BALL) {
      expect(contestStakeRefusal(f, 500), f).toBeNull();
      expect(contestStakeOnRound(f, 500), f).toBe(500);
      expect(contestStakeNotOffered(f), f).toBeNull();
    }
  });

  it("CONTROL: a contest tied to no round (the whole outing) keeps its stake", () => {
    expect(contestStakeNotOffered(null)).toBeNull();
    expect(contestStakeRefusal(null, 500)).toBeNull();
    expect(contestStakeOnRound(null, 500)).toBe(500);
  });

  it("never hands the ledger a negative or broken stake", () => {
    expect(contestStakeOnRound("Stroke Play", -300)).toBe(0);
    expect(contestStakeOnRound("Stroke Play", Number.NaN)).toBe(0);
    expect(contestStakeOnRound("Stroke Play", 499.6)).toBe(500);
  });

  it("the screen's reason says the winner is the PLAYER who hit the shot, and that no stake is taken", () => {
    const said = contestStakeNotOffered("Texas Scramble");
    expect(said).toContain("Texas Scramble");
    expect(said).toContain("the player who hit the shot");
    expect(said).toContain("no stake is taken");
  });

  it("agrees with the format catalogue rather than a second list", () => {
    for (const f of GOLF_FORMATS) {
      expect(contestStakeOnRound(f.name, 500), f.name).toBe(f.ball === "single" ? 0 : 500);
    }
  });
});

describe("one rule, three readers (P42)", () => {
  const expenses = readSource("src", "lib", "services", "expenses.ts");
  const action = readSource("src", "app", "actions", "contests.ts");

  it("the ledger's contest arithmetic is handed the stake through the rule, never the stored column", () => {
    // gameNets (the settle-up), moneyFor's list and stakeFor's exposure.
    expect(expenses.match(/contestStakeOnRound\(/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    const ledger = expenses.slice(expenses.indexOf("contestLedger("));
    const handed = ledger.slice(0, ledger.indexOf("entrantIds"));
    expect(handed, "gameNets hands contestLedger the stored stake").toMatch(/buyInCents:\s*contestStakeOnRound\(/);
  });

  it("the prizes screen mounts the contests on a shared-ball round, with the pots the scores settle still hidden there", () => {
    const prizes = readSource("src", "app", "(app)", "prizes", "page.tsx");
    expect(prizes).toMatch(/stakeNotOffered=\{contestStakeNotOffered\(week\.format\)\}/);
    expect(prizes).toMatch(/scoresGames=\{!perPlayerPotRefusal\(week\.format\)\}/);
    const card = readSource("src", "components", "ContestsClient.tsx");
    const gate = card.indexOf("{scoresGames && (");
    const section = card.indexOf("Settled by the scores");
    expect(gate, "ContestsClient no longer gates the pots the scores settle").toBeGreaterThan(-1);
    expect(section - gate, "the gate is not the one around the pots the scores settle").toBeGreaterThan(0);
    expect(section - gate).toBeLessThan(400);
  });

  it("addContest asks the rule before it writes", () => {
    const body = action.slice(action.indexOf("export async function addContest"), action.indexOf("export async function setContestEntrants"));
    expect(body.indexOf("contestStakeRefusal(")).toBeGreaterThan(-1);
    expect(body.indexOf("contestStakeRefusal(")).toBeLessThan(body.indexOf("prisma.contest.create"));
  });
});
