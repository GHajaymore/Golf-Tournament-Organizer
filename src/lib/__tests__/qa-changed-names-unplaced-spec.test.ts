import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs with no types
import { unplacedSpecLines } from "../../../scripts/qa/unplaced-specs.mjs";
import { readFileSync } from "node:fs";

const durations = JSON.parse(readFileSync("scripts/qa/spec-durations.json", "utf8"));
const placedSpec = "e2e/a-guest-takes-full-part.spec.ts";
const always = () => true;

describe("qa:changed names a new spec the manifest does not know", () => {
  it("names an unplaced spec and its missing timing", () => {
    const lines: string[] = unplacedSpecLines(["e2e/zz-brand-new.spec.ts"], always, durations);
    expect(lines.join("\n")).toContain("UNPLACED SPEC: e2e/zz-brand-new.spec.ts, add it to specs-by-area.mjs");
    expect(lines.join("\n")).toContain("NO TIMING: e2e/zz-brand-new.spec.ts");
  });

  it("CONTROL: a listed, timed spec is not named", () => {
    expect(unplacedSpecLines([placedSpec], always, durations)).toEqual([]);
  });

  it("CONTROL: a non-spec file, a nested file and a deleted spec are not named", () => {
    expect(unplacedSpecLines(["src/lib/zz.ts", "e2e/helpers/zz.spec.ts", "docs/testing.md"], always, durations)).toEqual([]);
    expect(unplacedSpecLines(["e2e/zz-deleted.spec.ts"], () => false, durations)).toEqual([]);
  });
});
