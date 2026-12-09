import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";

/**
 * NO SERVER ACTION LIVES WHERE THE SWEEPS CANNOT SEE IT (2026-12-06).
 *
 * `every-action-says-who-may-call-it`, `club-actions-check-the-role` and `audit-idor`
 * read `src/app/actions/*.ts` and nothing else. `openTournament`, the "Open" button on
 * the player's events list, was written INLINE in `me/events/page.tsx` with its own
 * `"use server"`, so a `"use server"` function is a public endpoint that none of them
 * could name, count or refuse. It delegated to `enterTournament` (which asks
 * `effectiveAccess`), but nothing held that delegation, nor checked its payload.
 *
 * Two guarantees, so the next one cannot arrive quietly either:
 *   1. A function body carrying its own `"use server"` directive (an inline action) exists
 *      nowhere under `src/app` except the actions folder. A file-level directive on a
 *      `*Actions` module is a different thing and is not this.
 *   2. `openTournament` is where the sweeps look, reads who is calling, validates what the
 *      form posted, never writes itself, and hands to `enterTournament`, which asks
 *      `effectiveAccess` BEFORE it sets the active tournament.
 */

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const APP = join(process.cwd(), "src", "app");
const ACTIONS = join(APP, "actions");

/** A `"use server"` that is the first statement of a function body, i.e. indented. */
const INLINE = /^[ \t]+["']use server["'];?[ \t]*$/m;

function inlineActions(files: string[]): string[] {
  return files
    .filter((f) => /\.(ts|tsx)$/.test(f))
    .filter((f) => INLINE.test(readFileSync(f, "utf8")))
    .map((f) => f.slice(process.cwd().length + 1).replace(/\\/g, "/"));
}

const auth = readSource("src", "app", "actions", "auth.ts");

function bodyOf(src: string, name: string): string {
  const at = src.indexOf(`export async function ${name}(`);
  if (at < 0) return "";
  const next = src.indexOf("\nexport ", at + 1);
  return src.slice(at, next < 0 ? undefined : next);
}

describe("a server action is where the sweeps look", () => {
  it("no inline `use server` function outside src/app/actions", () => {
    const outside = walk(APP).filter((f) => !f.startsWith(ACTIONS));
    expect(inlineActions(outside), "move it into src/app/actions and list it in WHO").toEqual([]);
  });

  it("CONTROL: the finder sees an inline action, and sees the real ones inside actions/", () => {
    const sample = ["async function openIt(f: FormData) {", '  "use server";', "  return;", "}"].join("\n");
    expect(INLINE.test(sample)).toBe(true);
    expect(INLINE.test('"use server";\nexport async function a() {}')).toBe(false);
  });

  it("openTournament is an exported action in auth.ts", () => {
    expect(bodyOf(auth, "openTournament")).not.toBe("");
  });

  it("openTournament asks who is calling, validates the posted id, never writes, and hands to enterTournament", () => {
    const body = bodyOf(auth, "openTournament");
    expect(body).toContain("getSession(");
    expect(body).toMatch(/typeof\s+\w+\s*!==\s*"string"|typeof\s+\w+\s*===\s*"string"/);
    expect(body).toMatch(/\.length\s*>\s*\d+|\.length\s*<=?\s*\d+/);
    expect(body).toContain("enterTournament(");
    expect(body).not.toMatch(/prisma\./);
  });

  it("enterTournament asks effectiveAccess BEFORE it sets the active tournament", () => {
    const body = bodyOf(auth, "enterTournament");
    const asks = body.indexOf("effectiveAccess(");
    const sets = body.indexOf("setActiveEvent(");
    expect(asks).toBeGreaterThanOrEqual(0);
    expect(sets).toBeGreaterThan(asks);
    expect(body.slice(asks, sets)).toContain("throw");
  });
});
