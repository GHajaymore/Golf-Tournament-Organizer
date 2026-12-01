import { describe, it, expect } from "vitest";
import { flightOptionLabel, flightTeeName } from "../flight-label";
import { teeIdFor } from "../handicap";
import { readSource } from "../../__tests__/source";

// Invented sets on one course, and one on another (a flight must never name a set from a course the round is not on).
const tees = new Map([
  ["t-white", { name: "White", courseId: "c1" }],
  ["t-blue", { name: "Blue", courseId: "c1" }],
  ["t-gold tees", { name: "Gold tees", courseId: "c1" }],
  ["t-away", { name: "Away", courseId: "c2" }],
]);
const base = { roundTeeId: "t-white", tees, playingAt: "c1" };

describe("a flight option names the tees the ONE resolver gives that flight (B174)", () => {
  it("every policy and flight: the name is the resolver's answer", () => {
    for (const policy of ["one", "flight", "own"]) {
      for (const flightTeeId of ["t-blue", null, "t-away", "t-gold tees"]) {
        const id = teeIdFor(policy, null, flightTeeId, "t-white", (t) => tees.get(t)?.courseId === "c1", null);
        expect(flightTeeName({ policy, flightTeeId, ...base }), `${policy} / ${flightTeeId}`).toBe(tees.get(id)?.name);
      }
    }
  });

  it("worked by hand: a flight's own set, the tournament's where it has none, one set for all, another course stepped past", () => {
    expect(flightTeeName({ policy: "flight", flightTeeId: "t-blue", ...base })).toBe("Blue");
    expect(flightTeeName({ policy: "own", flightTeeId: "t-blue", ...base })).toBe("Blue");
    expect(flightTeeName({ policy: "flight", flightTeeId: null, ...base })).toBe("White");
    expect(flightTeeName({ policy: "one", flightTeeId: "t-blue", ...base })).toBe("White");
    expect(flightTeeName({ policy: "flight", flightTeeId: "t-away", ...base })).toBe("White");
  });

  it("names nothing where no set resolves", () => {
    expect(flightTeeName({ policy: "flight", flightTeeId: null, roundTeeId: null, tees, playingAt: "c1" })).toBeNull();
  });

  it("the label: the flight, a dot, the tees; no double word; nothing extra without a name", () => {
    expect(flightOptionLabel("Flight B", "White")).toBe("Flight B · White tees");
    expect(flightOptionLabel("Seniors", "Gold tees")).toBe("Seniors · Gold tees");
    expect(flightOptionLabel("Flight B", null)).toBe("Flight B");
    expect(flightOptionLabel("Flight B", "  ")).toBe("Flight B");
  });

  it("Entries asks the helper, never a second way, and every picker prints the label", () => {
    const page = readSource("src/app/(app)/registration/page.tsx");
    expect(page).toMatch(/flightTeeName\(/);
    const client = readSource("src/components/RegistrationClient.tsx");
    expect(client.match(/flightOptionLabel\(f\.label, f\.tee\)/g)?.length).toBe(3);
    expect(client).not.toMatch(/\{f\.label\}/);
  });
});
