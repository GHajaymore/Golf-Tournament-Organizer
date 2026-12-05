import { describe, it, expect } from "vitest";
import { readSource } from "./source";
// @ts-expect-error plain .mjs tooling module without types
import { warnLines } from "../../../scripts/qa/dependencies-warn.mjs";

const canned = [
  { name: "zz-moderate-pkg", severity: "moderate", titles: ["Prototype pollution in zz"] },
  { name: "zz-high-pkg", severity: "high", titles: ["Remote code in zz"] },
  { name: "zz-low-pkg", severity: "low", titles: ["Minor thing"] },
];

describe("dependencies.mjs warns by name on moderate advisories", () => {
  it("names the moderate one and not the high or low", () => {
    expect(warnLines(canned)).toEqual(["WARN moderate: zz-moderate-pkg (Prototype pollution in zz)"]);
  });
  it("prints nothing when there is no moderate advisory", () => {
    expect(warnLines(canned.filter((x) => x.severity !== "moderate"))).toEqual([]);
  });
  it("the script prints them and does not let them change the exit code", () => {
    const src = readSource("scripts", "qa", "dependencies.mjs");
    expect(src).toContain("warnLines(found)");
    expect(src).toContain("process.exit(findings.length ? 1 : 0)");
  });
});
