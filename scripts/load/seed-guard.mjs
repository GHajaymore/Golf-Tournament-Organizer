/**
 * THE SEED GUARD: may the shotgun field be written to this database?
 *
 * Pure (takes the environment as an argument, touches nothing) so a test can press it.
 * It answers { ok: true } or { ok: false, reason }. WHEN UNSURE, IT REFUSES.
 *
 * Allowed, and only these:
 *   - this machine's own database (localhost, 127.0.0.1, ::1), whatever its name is called
 *     EXCEPT a name that looks like production;
 *   - another host the caller TYPED OUT in LOAD_DATABASE_HOST (a preview's copy), provided
 *     neither the host nor the database name looks like production, and the caller also
 *     says so in LOAD_DATABASE_IS_PREVIEW=yes.
 * Refused outright: Vercel's production environment, NODE_ENV=production on a remote host,
 * a URL that does not parse, a host or database name carrying a production marker.
 *
 * CLAUDE.md hard rule 1: a load test writes 144 cards; production holds real members.
 */

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"];

/** A word that, in a host or database name, means "real" — refuse on sight. */
const PRODUCTION_MARKERS = /(^|[^a-z0-9])(prod|production|live|main|master|primary|real)([^a-z0-9]|$)/i;

export function seedGuard(env) {
  const url = env.PRISMA_DATABASE_URL || env.DATABASE_URL || "";
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "DATABASE_URL is not set or not a URL." };
  }
  const host = parsed.hostname.toLowerCase();
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, "")).toLowerCase();
  if (!host) return { ok: false, reason: "the database URL names no host." };
  if (env.VERCEL_ENV === "production") return { ok: false, reason: "this is Vercel's production environment." };
  if (PRODUCTION_MARKERS.test(host)) return { ok: false, reason: `the host ${host} looks like production.` };
  if (PRODUCTION_MARKERS.test(dbName)) return { ok: false, reason: `the database name "${dbName}" looks like production.` };

  if (LOCAL_HOSTS.includes(host)) return { ok: true, host, dbName };

  if (env.NODE_ENV === "production") return { ok: false, reason: `NODE_ENV is production and ${host} is not this machine.` };
  if (env.LOAD_DATABASE_HOST !== host) {
    return { ok: false, reason: `${host} is not this machine's. A remote database is used only when its host is typed out: LOAD_DATABASE_HOST=${host}.` };
  }
  if (env.LOAD_DATABASE_IS_PREVIEW !== "yes") {
    return { ok: false, reason: `${host} is named, but not confirmed as a PREVIEW's copy: also set LOAD_DATABASE_IS_PREVIEW=yes.` };
  }
  return { ok: true, host, dbName };
}

/** A mark the teardown may delete by: `zz-` then something, nothing else. */
export function markRefusal(mark) {
  return /^zz-[a-z0-9][a-z0-9-]*$/.test(mark) ? null : `the mark "${mark}" must start zz- (and be lowercase letters, digits, dashes).`;
}
