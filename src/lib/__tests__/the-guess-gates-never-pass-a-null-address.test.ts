import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * B163 (Security Lead's ruling): `clientGuessGate(kind, null)` allows without counting, by design, for sign-in and code
 * sending only (their per-address limit still holds). The code door and the device mint are the gates with NO other
 * limit, so neither may ever hand it a null: each counts an address-less caller in one shared bucket.
 */
describe("the doors with no other limit never pass a null address", () => {
  it("the code door counts an address-less caller in one shared bucket", () => {
    const door = readSource("src/lib/services/code-door.ts");
    expect(door).toContain('const who = client ?? NO_ADDRESS;');
    expect(door).toContain("clientGuessGate(lane.client, who)");
    expect(door).toContain("clientGuessGate(lane.slow, who)");
    expect(door).not.toMatch(/clientGuessGate\([^)]*\bnull\b/);
  });
  it("the device mint counts an address-less caller in one shared bucket", () => {
    const mint = readSource("src/lib/services/known-device.ts");
    expect(mint).toContain('(await clientAddress()) ?? "no-client-address"');
    expect(mint).toContain('clientGuessGate("guest-mint-slow", client)');
    expect(mint).not.toMatch(/clientGuessGate\([^)]*\bnull\b/);
  });
  it("a counter that cannot be written is refused, never allowed, in the limiter's own catch", () => {
    const limiter = readSource("src/lib/rate-limit.ts");
    const catchBlock = limiter.slice(limiter.indexOf("could not count a client attempt"));
    expect(catchBlock).toContain("unavailableDecision()");
    expect(catchBlock).not.toMatch(/return none/);
  });
});
