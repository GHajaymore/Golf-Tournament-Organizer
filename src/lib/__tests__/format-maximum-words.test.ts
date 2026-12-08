import { describe, it, expect } from "vitest";
import { GOLF_FORMATS } from "../formats";
import { formatCountsBestBalls, maximumPerHoleLine, MAXIMUM_PER_HOLE_ORGANIZER } from "../format-maximum-words";
import { GUIDE_STEPS } from "../guide-steps";
import { PLAYER_HELP_TOPICS } from "../player-help";

const stroke = "Stroke Play Round";
const match = "Round Robin";

describe("the Maximum Score words (Rule 21.2b, Golf Pro 8 Dec 2026)", () => {
  it("says the ruling in the organizer's words", () => {
    expect(MAXIMUM_PER_HOLE_ORGANIZER).toBe("Maximum per hole: net double bogey (Rule 21.2)");
  });

  it("names exactly the team-aggregate individual-ball formats", () => {
    const names = GOLF_FORMATS.filter((f) => formatCountsBestBalls(f.name)).map((f) => f.name).sort();
    expect(names).toEqual(["Best Ball", "Four-Ball", "Shamble"]);
  });

  it("is said for those formats in stroke play, and not in match play or for other formats", () => {
    expect(maximumPerHoleLine("Four-Ball", stroke)).toBe(MAXIMUM_PER_HOLE_ORGANIZER);
    expect(maximumPerHoleLine("Best Ball", stroke)).toBe(MAXIMUM_PER_HOLE_ORGANIZER);
    expect(maximumPerHoleLine("Four-Ball", match)).toBeNull();
    expect(maximumPerHoleLine("Scramble", stroke)).toBeNull();
    expect(maximumPerHoleLine("Stroke Play", stroke)).toBeNull();
  });

  it("is in the guide and the player's Help, in the same meaning", () => {
    expect(JSON.stringify(GUIDE_STEPS)).toContain("maximum of net double bogey (Rule 21.2");
    expect(JSON.stringify(PLAYER_HELP_TOPICS)).toContain("net double bogey");
  });
});
