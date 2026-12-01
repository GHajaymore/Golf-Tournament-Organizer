/**
 * Pure formatting for the "stall-cdp:" lines the stalled-click helper writes when the page's main
 * thread does not answer (B112). No browser, no Playwright: unit-tested in
 * `src/lib/__tests__/stall-cdp-format.test.ts`.
 */
export const STALL_CDP_PREFIX = "stall-cdp:";

export type PausedFrame = { functionName?: string; url?: string; lineNumber?: number; columnNumber?: number };
export type CdpMetric = { name: string; value: number };

/** The counters worth comparing between two samples (a layout loop shows as climbing counts). */
export const WATCHED_METRICS = ["LayoutCount", "RecalcStyleCount", "LayoutDuration", "ScriptDuration", "TaskDuration"] as const;

/** Paused call frames, top first. CDP line numbers are 0-based; people read 1-based. */
export function formatFrames(frames: PausedFrame[], max = 8): string[] {
  if (frames.length === 0) return [`${STALL_CDP_PREFIX} paused with no call frames`];
  const shown = frames.slice(0, max).map((f, i) => {
    const name = f.functionName && f.functionName.length > 0 ? f.functionName : "(anonymous)";
    const url = f.url && f.url.length > 0 ? f.url.slice(0, 160) : "(no url)";
    const line = typeof f.lineNumber === "number" ? f.lineNumber + 1 : "?";
    const col = typeof f.columnNumber === "number" ? f.columnNumber + 1 : "?";
    return `${STALL_CDP_PREFIX}   #${i} ${name} ${url}:${line}:${col}`;
  });
  const more = frames.length > max ? [`${STALL_CDP_PREFIX}   ... ${frames.length - max} more frame(s)`] : [];
  return [`${STALL_CDP_PREFIX} JS is running: paused in ${frames.length} frame(s), top first`, ...shown, ...more];
}

function pick(metrics: CdpMetric[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of metrics) if ((WATCHED_METRICS as readonly string[]).includes(m.name)) out[m.name] = m.value;
  return out;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Two Performance.getMetrics samples taken `gapMs` apart, one line per watched counter. */
export function formatMetricsDelta(first: CdpMetric[], second: CdpMetric[], gapMs: number): string[] {
  const a = pick(first);
  const b = pick(second);
  const lines = [`${STALL_CDP_PREFIX} Performance.getMetrics, two samples ${gapMs} ms apart (counts climbing = a layout/style loop; only ScriptDuration climbing = JS)`];
  for (const name of WATCHED_METRICS) {
    if (name in a && !(name in b)) {
      lines.push(`${STALL_CDP_PREFIX}   ${name}: ${round(a[name])} -> no answer (the page was blocked again after resuming)`);
      continue;
    }
    if (!(name in a) || !(name in b)) {
      lines.push(`${STALL_CDP_PREFIX}   ${name}: not reported`);
      continue;
    }
    lines.push(`${STALL_CDP_PREFIX}   ${name}: ${round(a[name])} -> ${round(b[name])} (+${round(b[name] - a[name])})`);
  }
  return lines;
}

/** One line for a CDP step that did not answer or threw. */
export function formatCdpFailure(step: string, why: string): string {
  return `${STALL_CDP_PREFIX} ${step}: ${why.replace(/\s+/g, " ").slice(0, 160)}`;
}

export type ProcessInfoRow = { type?: string; id?: number; cpuTime?: number };

/** SystemInfo.getProcessInfo rows: renderer cpuTime is cumulative seconds, so two samples give a rate. */
export function formatProcessCpu(first: ProcessInfoRow[], second: ProcessInfoRow[], gapMs: number): string[] {
  const before = new Map(first.map((p) => [p.id, p.cpuTime ?? 0]));
  const rows = second
    .filter((p) => p.type === "renderer" && before.has(p.id))
    .map((p) => {
      const used = (p.cpuTime ?? 0) - (before.get(p.id) ?? 0);
      return `${STALL_CDP_PREFIX}   renderer pid ${p.id}: ${round(used)} s CPU in ${gapMs} ms (${Math.round((used * 1000 * 100) / gapMs)}% of one core; ~100% = spinning, ~0% = frozen or waiting)`;
    });
  if (rows.length === 0) return [`${STALL_CDP_PREFIX} SystemInfo.getProcessInfo: no renderer rows`];
  return [`${STALL_CDP_PREFIX} renderer CPU (SystemInfo.getProcessInfo)`, ...rows];
}

/** The busiest renderer's CPU as a percentage of one core between two samples, or null when unreadable. */
export function busiestRendererPct(first: ProcessInfoRow[], second: ProcessInfoRow[], gapMs: number): number | null {
  const before = new Map(first.map((p) => [p.id, p.cpuTime ?? 0]));
  const pcts = second.filter((p) => p.type === "renderer" && before.has(p.id)).map((p) => (((p.cpuTime ?? 0) - (before.get(p.id) ?? 0)) * 100000) / gapMs);
  return pcts.length === 0 ? null : Math.round(Math.max(...pcts));
}

/** What the signals together say. Frames from Debugger.pause win; otherwise CPU tells a busy native loop from a hang. */
export function stallVerdict(input: { frames: PausedFrame[] | null; busiestRendererPct: number | null }): string {
  const { frames, busiestRendererPct: pct } = input;
  if (frames && frames.length > 0) {
    const top = frames[0];
    return `${STALL_CDP_PREFIX} VERDICT: JS spin. Debugger.pause interrupted it; top frame ${top.functionName || "(anonymous)"} ${top.url ?? ""}:${typeof top.lineNumber === "number" ? top.lineNumber + 1 : "?"}`;
  }
  if (pct === null) return `${STALL_CDP_PREFIX} VERDICT: inconclusive. No pause, and renderer CPU could not be read`;
  if (pct >= 50) return `${STALL_CDP_PREFIX} VERDICT: native loop. No JS to pause but the renderer burns ${pct}% of a core: layout/style/paint spinning`;
  if (pct <= 10) return `${STALL_CDP_PREFIX} VERDICT: blocked or frozen. No JS to pause and the renderer is idle (${pct}%): hung or starved process, not a loop`;
  return `${STALL_CDP_PREFIX} VERDICT: inconclusive. No pause and renderer CPU ${pct}% is between idle and spinning`;
}
