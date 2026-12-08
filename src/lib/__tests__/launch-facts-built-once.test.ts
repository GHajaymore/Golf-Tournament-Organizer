import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource, stripComments, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";
import { setupFlow } from "../domain/setup-flow";
import { setupFactsOf, tournamentStatus } from "../domain/tournament-status";
import { screenName } from "../nav";
import { FAMILY_FIXTURES, FAMILIES } from "../domain/__tests__/tournament-facts-fixtures";

/**
 * THE LAUNCH FACTS ARE BUILT ONCE (gap G3, 2026-10-31).
 *
 * The workflow review found them built three times — the dashboard, the launch
 * action and the setup flow, each from its own queries — so the setup rail
 * could say "4 of 5" while Launch went through. Now `launchFactsFrom`
 * (domain/launch-check.ts) is the one builder, and everybody asks
 * `launchCheckFor`, which reads the setup flow's own facts.
 *
 * The shape banned is a call of `launchRefusal(` or a value typed `LaunchFacts`
 * anywhere but the gate that defines them and the one builder.
 */
const ALLOWED = new Set(["src/lib/domain/phase-gate.ts", "src/lib/domain/launch-check.ts"]);

/** Whether a source file builds launch facts of its own. */
function buildsLaunchFacts(src: string): boolean {
  const code = stripComments(src);
  return /\blaunchRefusal\s*\(/.test(code) || /\bLaunchFacts\b/.test(code);
}

const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "__tests__") walk(p, out);
    } else if (/\.(ts|tsx)$/.test(name)) out.push(p.split("\\").join("/"));
  }
  return out;
};

describe("one builder of the launch facts", () => {
  const files = walk("src");

  it("CONTROL: the sweep reads the source, and sees a copy when there is one", () => {
    expect(files.length).toBeGreaterThan(400);
    // The builder itself is seen…
    expect(buildsLaunchFacts(readSource("src/lib/domain/launch-check.ts"))).toBe(true);
    // …and so is the dashboard's old copy, as it was written before G3.
    const oldDashboard = `const phaseBlock = lifecycleAction?.kind === "launch"
      ? launchRefusal({
          playingRounds: state.stages.filter((s) => isPlayingRound(s.type)).length,
          confirmed: state.confirmed.length,
        })
      : null;`;
    expect(buildsLaunchFacts(oldDashboard)).toBe(true);
    // A comment naming the gate is not a copy.
    expect(buildsLaunchFacts("// asks launchRefusal( through launchCheckFor\nconst x = 1;")).toBe(false);
  });

  it("no file but the gate and the builder calls launchRefusal or builds LaunchFacts", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const copies = files.filter((f) => !ALLOWED.has(f) && buildsLaunchFacts(readSource(f)));
    expect(copies, "a second builder of the launch facts").toEqual([]);
  });

  it("the dashboard and the action ask the setup flow's verdict", () => {
    /**
     * Since the state machine's PR 3 the dashboard's button asks the machine
     * (`tournamentStatusFor`), and the machine's launch refusal IS the flow's
     * verdict first — `todayLaunch.refusal`, from the same builder — then the
     * panel's added holds. Since PR 4 the action asks the SAME refusal
     * (`refusals.launch`, through `tournamentStatusNow`), so the button and the
     * action cannot disagree in either direction: the guarantee this test
     * exists for. Pinned in source here and in behaviour below.
     */
    expect(readSource("src/app/(app)/dashboard/page.tsx")).toMatch(/await tournamentStatusFor\(session\.eventId, state\.today\)/);
    expect(readSource("src/lib/domain/tournament-status.ts")).toMatch(/const todayLaunch = flow\?\.launch \?\? null;/);
    expect(readSource("src/lib/domain/tournament-status.ts")).toMatch(/:\s*\(todayLaunch\?\.refusal \?\? /);
    expect(readSource("src/app/actions/tournament.ts")).toMatch(/const told = await tournamentStatusNow\(eventId\);\s*if \(!told\) return \{ ok: false, error: "This tournament could not be found\." \};\s*const refusal = told\.status\.refusals\.launch;/);
    expect(readSource("src/lib/services/tournament-status.ts")).toMatch(/return tournamentStatusFor\(eventId, await todayForEvent\(eventId\)\)/);
    // And the flow's verdict is the builder's, so the rail asks it too.
    expect(readSource("src/lib/domain/setup-flow.ts")).toMatch(/launchCheck\(/);
    expect(readSource("src/lib/domain/launch-check.ts")).toMatch(/launchRefusal\(launchFactsFrom\(f\)\)/);
  });

  it("the machine refuses everything the action's gate refuses, in the gate's own words (PR 3)", () => {
    for (const family of FAMILIES.filter((f) => f !== "casual")) {
      for (const over of [{}, { dated: false }, { confirmed: 0 }, { rounds: [] }, { missingCards: [{ stageId: "r1", label: "Round 1", course: "Invented Links" }] }]) {
        const f = { ...FAMILY_FIXTURES[family](), ...over };
        const gate = setupFlow(setupFactsOf(f), (h) => screenName(h)).launch.refusal;
        if (gate) expect(tournamentStatus(f).refusals.launch, `${family} ${JSON.stringify(over)}`).toBe(gate);
      }
    }
  });

  it("SECURITY: the action reads setup only after the organizer gate, for the event it resolved", () => {
    // `launchTournament` is a public endpoint. Its refusals name this
    // tournament's rounds and screens, so they must be behind the gate.
    // Since PR 4 the body behind the gate is `launchNow`, which is NOT exported
    // (an export would be an endpoint with no gate) and is reached only from
    // behind the gate of its ONE door (F2: `setEventStatus("live")` launched too, and now refuses).
    const src = readSource("src/app/actions/tournament.ts");
    const body = src.slice(src.indexOf("export async function launchTournament("));
    const gate = body.indexOf("await adminEventOrRefusal()");
    const facts = body.indexOf("return launchNow(gate.eventId)");
    expect(gate).toBeGreaterThan(-1);
    expect(facts, "launch reads setup before the organizer gate").toBeGreaterThan(gate);
    expect(body.slice(gate, facts)).toMatch(/if \("refused" in gate\) return \{ ok: false, error: gate\.refused \}/);
    expect(src).toMatch(/\nasync function launchNow\(eventId: string\)/);
    expect(src).not.toMatch(/export async function launchNow/);
    // The status door never launches (F2): its body, up to the next export, names no `launchNow(`.
    const status = src.slice(src.indexOf("export async function setEventStatus("));
    const statusBody = status.slice(0, status.indexOf("\nexport ", 1));
    expect(statusBody.length).toBeGreaterThan(100);
    expect(statusBody, "setEventStatus launches again: launching has one door").not.toMatch(/launchNow\(/);
    expect(src.match(/launchNow\(/g)?.length, "launchNow reached from a second place").toBe(2);
  });
});
