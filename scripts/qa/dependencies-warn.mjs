/**
 * The WARN lines `dependencies.mjs` prints for lesser (not high or critical) advisories in the
 * production tree. A warning only: it never changes the exit code and never decides what is accepted.
 * `found` is the script's list of { name, severity, titles }.
 */
export function warnLines(found, blocking = ["high", "critical"]) {
  return found
    .filter((x) => x.severity === "moderate" && !blocking.includes(x.severity))
    .map((x) => `WARN moderate: ${x.name} (${x.titles?.[0] ?? "no title given"})`);
}
