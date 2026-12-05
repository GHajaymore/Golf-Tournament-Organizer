import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";
import { pushKeysHeld } from "@/lib/services/push";

/**
 * A PUSH SUBSCRIPTION'S KEYS ARE CLEANED IN ONE PLACE (#1430 gate, F1).
 *
 * A save stored keys cleaned by one copy of the rule and Turn off narrowed its delete by another; had they
 * drifted (one stopped trimming) a Turn off would have matched nothing and still answered Off. The rule is
 * `pushKeysHeld` in `services/push.ts`. This works the rule by hand, then sweeps every source file for a
 * second copy: a `.trim()` followed by the 256-length bound written anywhere else.
 */

const SRC = join(process.cwd(), "src");

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      sources(p, out);
    } else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

/** A length bound of 256 written next to a trim: the shape of a key cleaner. */
const COPY = /\.trim\(\)[\s\S]{0,160}?\.length\s*<=?\s*256|\.length\s*<=?\s*256[\s\S]{0,160}?\.trim\(\)/;

describe("a push key is cleaned in one place", () => {
  it("the rule: two strings, trimmed, 1 to 256 long; anything else is null", () => {
    expect(pushKeysHeld({ p256dh: "  a ", auth: "b" })).toEqual({ p256dh: "a", auth: "b" });
    expect(pushKeysHeld({ p256dh: "x".repeat(256), auth: "b" })).not.toBeNull();
    expect(pushKeysHeld({ p256dh: "x".repeat(257), auth: "b" })).toBeNull();
    expect(pushKeysHeld({ p256dh: "   ", auth: "b" })).toBeNull();
    expect(pushKeysHeld({ p256dh: "a", auth: 5 })).toBeNull();
    expect(pushKeysHeld({ p256dh: "a" })).toBeNull();
    expect(pushKeysHeld(null)).toBeNull();
    expect(pushKeysHeld("keys")).toBeNull();
  });

  it("only services/push.ts holds the cleaner (control: it does)", () => {
    const holders = sources(SRC)
      .map((f) => relative(SRC, f).replace(/\\/g, "/"))
      .filter((f) => COPY.test(readSource("src", f)));
    expect(holders).toEqual(["lib/services/push.ts"]);
  });

  it("the save and the Turn off both ask pushKeysHeld", () => {
    const action = readSource("src/app/actions/push.ts");
    expect(action.match(/pushKeysHeld\(/g)?.length).toBeGreaterThanOrEqual(2);
  });
});
