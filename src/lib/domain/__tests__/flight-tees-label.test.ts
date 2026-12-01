import { describe, it, expect } from "vitest";
import { flightOptionLabel } from "../flight-label";
import { readSource } from "../../__tests__/source";

describe("a flight option names the tees the ONE resolver gives that flight (B174)", () => {
  it("the label: the flight, a dot, the tees; no double word; nothing extra without a name", () => {
    expect(flightOptionLabel("Flight B", "White")).toBe("Flight B · White tees");
    expect(flightOptionLabel("Seniors", "Gold tees")).toBe("Seniors · Gold tees");
    expect(flightOptionLabel("Flight B", null)).toBe("Flight B");
    expect(flightOptionLabel("Flight B", "  ")).toBe("Flight B");
  });

  it("Entries asks the helper, never a second way, and every picker prints the label", () => {
    const page = readSource("src/app/(app)/registration/page.tsx");
    // The ONE resolver, asked for the flight alone (no player's own set, no ladies' rung): never a second way to compute a tee.
    expect(page).toMatch(/const flightTee = [\s\S]*?teeIdFor\(teePolicy, null, flightTeeId, roundTee, /);
    expect(page).toMatch(/tee: flightTee\(g\.teeId\)/);
    const client = readSource("src/components/RegistrationClient.tsx");
    expect(client.match(/flightOptionLabel\(f\.label, f\.tee\)/g)?.length).toBe(3);
    expect(client).not.toMatch(/\{f\.label\}/);
  });
});
