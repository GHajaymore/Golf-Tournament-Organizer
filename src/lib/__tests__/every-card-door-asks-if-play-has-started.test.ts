import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource } from "./source";

/**
 * EVERY DOOR THAT WRITES THE EVENT'S OWN CARD ASKS WHETHER PLAY HAS STARTED (D8).
 *
 * Par and stroke index decide Stableford points, net scores, the net double
 * bogey cap and where strokes fall, so a card rewritten under scored cards
 * silently re-scores a finished competition. The tee doors already ask
 * (`acrossRoundsRefusal`); the event's own card (`customPars`, `customYards`,
 * `customStrokeIndex`) has several writers, and each `"use server"` export
 * that writes it must ask a play-has-started refusal before it does.
 *
 * ONE exception is listed, `saveCustomCourse`, because it is the open defect
 * (D8). The list may only SHRINK: a door that gains its refusal comes off the
 * list (the test below goes red until it does, so the list cannot rot), and a
 * new door is never added to it.
 *
 * Pinned by the audit cell `custom-course-card-after-play.audit.test.ts`.
 */

/** Names whose call means "has play started on this card?" was asked. */
const ASKS = /\b(refuseIfLocked|acrossRoundsRefusal|settlePlayedCards|playedHere|refuseIfCardScored)\b/;
/** A source token that writes (or clears) the event's own card. */
const WRITES = /\b(customPars|customYards|customStrokeIndex|clearedCard)\b/;

/** The ONE listed exception. May only shrink; never add to it. */
const EXCEPTIONS: readonly string[] = ["tournament.ts#saveCustomCourse"];

function doorsOf(src: string): { name: string; body: string }[] {
  const starts = [...src.matchAll(/^export\s+async\s+function\s+(\w+)/gm)];
  return starts.map((m, i) => ({
    name: m[1],
    body: src.slice(m.index!, i + 1 < starts.length ? starts[i + 1].index! : src.length),
  }));
}

/** Doors of one source text that write the card and do not ask. */
function unasked(file: string, src: string): string[] {
  return doorsOf(src)
    .filter((d) => WRITES.test(d.body) && !ASKS.test(d.body))
    .map((d) => `${file}#${d.name}`);
}

function filesMarkedUseServer(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) {
      if (e === "__tests__" || e === "node_modules") continue;
      filesMarkedUseServer(p, out);
    } else if (/\.tsx?$/.test(e) && !/\.test\.tsx?$/.test(e)) {
      const rel = relative(process.cwd(), p).split("\\").join("/");
      if (/^\s*["']use server["']/.test(readSource(rel))) out.push(rel);
    }
  }
  return out;
}

describe("every card door asks if play has started (D8)", () => {
  const files = filesMarkedUseServer(join(process.cwd(), "src"));
  const found = files.flatMap((f) => unasked(f.split("/").pop()!, readSource(f)));

  it("sees the use-server files (the sweep is looking at something)", () => {
    expect(files.some((f) => f.endsWith("app/actions/tournament.ts"))).toBe(true);
    expect(files.some((f) => f.endsWith("app/actions/courses.ts"))).toBe(true);
  });

  it("sees the writers that DO ask (so an empty answer is not a blind scan)", () => {
    const all = files.flatMap((f) => doorsOf(readSource(f)).filter((d) => WRITES.test(d.body)).map((d) => d.name));
    expect(all).toEqual(expect.arrayContaining(["saveCustomCourse", "saveEvent", "deleteClubCourse"]));
  });

  it("no door writes the card without asking, except the one listed", () => {
    const stray = found.filter((d) => !EXCEPTIONS.includes(d));
    expect(stray).toEqual([]);
  });

  it("the exception list only shrinks: a listed door that now asks must come off", () => {
    const stale = EXCEPTIONS.filter((d) => !found.includes(d));
    expect(stale).toEqual([]);
    expect(EXCEPTIONS.length).toBeLessThanOrEqual(1);
  });

  it("CONTROL: a planted second door is found", () => {
    const planted = `"use server";
export async function saveCard() { await refuseIfLocked(1); await prisma.event.update({ data: { customPars: "[]" } }); }
export async function plantedDoor(pars: number[]) {
  await prisma.event.update({ where: { id }, data: { customStrokeIndex: JSON.stringify(pars) } });
}
export async function unrelated() { return 1; }`;
    expect(unasked("planted.ts", planted)).toEqual(["planted.ts#plantedDoor"]);
  });
});
