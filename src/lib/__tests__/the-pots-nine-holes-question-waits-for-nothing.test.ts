import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * `KNOWN_OFF_CLIENT` (transactions-stay-on-their-own-connection.test.ts) lets a transaction return
 * `potsOnNewHoles(…)` without handing on its client, because that function is pure. This is the proof of it:
 * nothing in its file waits for anything, or names the database. In a file of its own because it reads the text
 * of a module under mutation (`CANNOT_RUN_IN_THE_SANDBOX`, vitest.mutation.config.ts).
 */
describe("the one call a transaction returns off its client", () => {
  it("waits for nothing and never names the database", () => {
    const src = readSource("src/lib/domain/skins-pot.ts");
    expect(src, "CONTROL: this is the file that holds it").toContain("export function potsOnNewHoles");
    expect(src).not.toMatch(/\bprisma\b|\basync\b|\bawait\b|\bPromise\b/);
  });
});
