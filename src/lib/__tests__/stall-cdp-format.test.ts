import { describe, expect, it } from "vitest";
import { busiestRendererPct, stallVerdict, formatCdpFailure, formatFrames, formatMetricsDelta, formatProcessCpu, STALL_CDP_PREFIX } from "../../../e2e/stall-cdp-format";

describe("stall-cdp formatting (B112)", () => {
  it("names the top frames, 1-based, and caps the list", () => {
    const frames = Array.from({ length: 10 }, (_, i) => ({ functionName: i === 0 ? "spin" : "", url: "http://x/app.js", lineNumber: i, columnNumber: 4 }));
    const out = formatFrames(frames, 3);
    expect(out[0]).toContain("10 frame(s)");
    expect(out[1]).toBe(`${STALL_CDP_PREFIX}   #0 spin http://x/app.js:1:5`);
    expect(out[2]).toContain("(anonymous)");
    expect(out.at(-1)).toContain("7 more frame(s)");
    expect(out.every((l) => l.startsWith(STALL_CDP_PREFIX))).toBe(true);
  });

  it("says so when paused with no frames", () => {
    expect(formatFrames([])[0]).toContain("no call frames");
  });

  it("shows climbing counts as a delta and flags a missing metric", () => {
    const a = [{ name: "LayoutCount", value: 100 }, { name: "ScriptDuration", value: 1.5 }, { name: "Other", value: 9 }];
    const b = [{ name: "LayoutCount", value: 4100 }, { name: "ScriptDuration", value: 1.5 }];
    const out = formatMetricsDelta(a, b, 1000);
    expect(out).toContain(`${STALL_CDP_PREFIX}   LayoutCount: 100 -> 4100 (+4000)`);
    expect(out).toContain(`${STALL_CDP_PREFIX}   ScriptDuration: 1.5 -> 1.5 (+0)`);
    expect(out).toContain(`${STALL_CDP_PREFIX}   TaskDuration: not reported`);
    expect(out.join("\n")).not.toContain("Other");
  });

  it("turns cumulative renderer CPU into a rate and ignores other processes", () => {
    const out = formatProcessCpu(
      [{ type: "renderer", id: 7, cpuTime: 10 }, { type: "browser", id: 1, cpuTime: 5 }],
      [{ type: "renderer", id: 7, cpuTime: 10.98 }, { type: "browser", id: 1, cpuTime: 6 }],
      1000,
    );
    expect(out.join("\n")).toContain("renderer pid 7: 0.98 s CPU in 1000 ms (98% of one core");
    expect(out.join("\n")).not.toContain("browser");
    expect(formatProcessCpu([], [], 1000)[0]).toContain("no renderer rows");
  });

  it("reports a second sample that never answered as data, not as missing", () => {
    const out = formatMetricsDelta([{ name: "LayoutCount", value: 5 }], [], 1000);
    expect(out).toContain(`${STALL_CDP_PREFIX}   LayoutCount: 5 -> no answer (the page was blocked again after resuming)`);
  });

  it("gives the verdict matrix: frames name JS, otherwise CPU separates a native loop from a hang", () => {
    const frames = [{ functionName: "spin", url: "http://x/a.js", lineNumber: 2 }];
    expect(stallVerdict({ frames, busiestRendererPct: 3 })).toContain("JS spin");
    expect(stallVerdict({ frames, busiestRendererPct: 3 })).toContain("spin http://x/a.js:3");
    expect(stallVerdict({ frames: null, busiestRendererPct: 98 })).toContain("native loop");
    expect(stallVerdict({ frames: null, busiestRendererPct: 1 })).toContain("blocked or frozen");
    expect(stallVerdict({ frames: null, busiestRendererPct: 30 })).toContain("inconclusive");
    expect(stallVerdict({ frames: null, busiestRendererPct: null })).toContain("inconclusive");
  });

  it("takes the busiest renderer's percentage", () => {
    const a = [{ type: "renderer", id: 1, cpuTime: 1 }, { type: "renderer", id: 2, cpuTime: 1 }];
    const b = [{ type: "renderer", id: 1, cpuTime: 1.1 }, { type: "renderer", id: 2, cpuTime: 1.95 }];
    expect(busiestRendererPct(a, b, 1000)).toBe(95);
    expect(busiestRendererPct([], [], 1000)).toBeNull();
  });

  it("keeps a failure on one prefixed line", () => {
    const l = formatCdpFailure("Debugger.pause", "boom\n  at x");
    expect(l).toBe(`${STALL_CDP_PREFIX} Debugger.pause: boom at x`);
  });
});
