import { describe, it, expect } from "vitest";
import { TOURNAMENT_TEMPLATES } from "@/lib/tournament-templates";
import { findFormat } from "@/lib/formats";
import { readSource } from "./source";

/**
 * S5 (H2 9, 10; H15 4, 8; H18 F7; 12 Dec 2026): a set-up card or a line of Help says what the app does, not what a club might hope.
 * Each line below was a claim the app did not keep. Pinned by what the words must say and must not.
 */
const template = (key: string) => TOURNAMENT_TEMPLATES.find((t) => t.key === key)!;
const guide = readSource("src/lib/guide-steps.ts");

describe("set-up cards and help say what the app does", () => {
  it("Texas Scramble: the number of drives is the Committee's, and the app does not count them", () => {
    const said = findFormat("Texas Scramble").desc;
    expect(said).toMatch(/Committee sets that number/);
    expect(said).toMatch(/does not count drives/);
    expect(guide).toMatch(/Texas has a minimum-drives rule\. The Committee sets the number/);
  });

  it("member-guest round robin: the template does not make flights of six, and the card says where to set them", () => {
    const blurb = template("member-guest-rr").blurb;
    expect(blurb).not.toMatch(/in flights of six/);
    expect(blurb).toMatch(/Set the flights to six pairs on Flights/);
  });

  it("the league round robin template plays net at the Rules allowance, and says so", () => {
    expect(template("league-round").blurb).toMatch(/net: strokes are given at the Rules allowance/);
    expect(guide).toMatch(/"Everyone plays everyone in their flight, net: strokes are given at the Rules allowance/);
  });

  it("the Stroke Play start is net, and the guide says how a gross championship is set up (rulings of RD-08, 14 Dec 2026)", () => {
    expect(template("club-championship").blurb).toMatch(/net: strokes are given at the Rules allowance/);
    expect(guide).toMatch(/It is net, at the Rules allowance\. A club championship is usually gross: change Scoring to Gross, and add a Best net prize\./);
  });

  it("the league section says what a walkover is worth, and a cup's what a medal beside it does", () => {
    expect(guide).toMatch(/A walkover scores its points\. Its holes are not counted when clubs are level\./);
    expect(guide).toMatch(/under “Round 2, Medal \(net\)\. Own result, not in the cup\.” Press \*\*The cup\*\* for the score\./);
  });

  it("Copy last event carries the rule for flights, never the flights", () => {
    expect(guide).toMatch(/the rule for flights \(how many play in a flight: the flights themselves are made again from the new field\)/);
    expect(readSource("src/components/CopyLastEvent.tsx")).toMatch(/the rule for flights \(the flights are made again from the new field\)/);
    expect(guide).not.toMatch(/who decides the tees, flight rules,/);
  });

  it("the prize list: places for an ordinary board only, names alone for a team round", () => {
    expect(guide).toMatch(/in a stroke play or Stableford event, or one decided on singles matches, the list shows finishing places to help; where a team round, pairs' matches, skins or Nassau decide it, or the rounds make no total, it lists the players by name with no places/);
  });
});
