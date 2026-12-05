/**
 * A NEW E2E SPEC THAT NOTHING PLACES (backlog 2 Nov, built 5 Dec).
 *
 * `qa-framework.test.ts` holds every spec on disk to `specs-by-area.mjs`, and `ci-e2e-matrix.test.ts` holds
 * it to `spec-durations.json`; both go red only on CI, often after merging main. `npm run qa:changed` asks
 * the same two questions of the changed files so the builder learns it first. Pure: the caller hands in
 * what is on disk. It reads the manifest's lists; it does not keep a second copy of them.
 */
import { ALWAYS_ON, AREAS, FULL_ONLY } from "./specs-by-area.mjs";

const SPEC = /^e2e\/[^/]+\.spec\.ts$/;
const PROJECTS = ["desktop", "phone", "small-phone"];

/**
 * Lines for each changed spec that is on disk and is not placed, or has no timing in a project.
 *   paths       changed paths
 *   exists(p)   whether the file is on disk (a deleted spec is not unplaced)
 *   durations   the parsed `spec-durations.json` ({ projects: { desktop: {spec: s} } })
 */
export function unplacedSpecLines(paths, exists, durations, manifest = { areas: AREAS, alwaysOn: ALWAYS_ON, fullOnly: FULL_ONLY }) {
  const placed = new Set([...manifest.alwaysOn, ...manifest.fullOnly]);
  for (const a of Object.values(manifest.areas)) for (const s of a.specs) placed.add(s);
  const lines = [];
  for (const p of paths) {
    if (!SPEC.test(p) || !exists(p)) continue;
    if (!placed.has(p)) lines.push(`UNPLACED SPEC: ${p}, add it to specs-by-area.mjs`);
    const missing = PROJECTS.filter((j) => !(p in (durations?.projects?.[j] ?? {})));
    if (missing.length) lines.push(`NO TIMING: ${p}, add it to spec-durations.json for ${missing.join(", ")} (0 for a project that skips it)`);
  }
  return lines;
}
