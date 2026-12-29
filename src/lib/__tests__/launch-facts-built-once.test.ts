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

  /**
   * A ROUND OWED ITS COURSE (23 Dec 2026) is one rule (`courseOwedFact`, launch-check.ts) with ONE builder of its rows: the
   * tournament's facts. A second caller would be a second answer to "which rounds are asked", waiting to disagree with the gate.
   */
  it("courseOwedFact is asked by the one builder of the tournament's facts, and nowhere else", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const asks = (src: string) => /\bcourseOwedFact\s*\(/.test(stripComments(src).replace("export function courseOwedFact(", ""));
    expect(asks("const owed = courseOwedFact({ keepsNoSet: true });"), "CONTROL: a call is seen").toBe(true);
    expect(asks("// courseOwedFact( is the rule\nconst x = 1;"), "CONTROL: a comment is not a call").toBe(false);
    expect(files.filter((f) => asks(readSource(f)))).toEqual(["src/lib/services/tournament-facts.ts"]);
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
    // Since S4 the action hands the press to the service, which reads the machine itself and refuses in the rule's answer.
    expect(readSource("src/app/actions/tournament.ts")).toMatch(/const res = await publishToPlayersNow\(gate\.eventId, new Date\(\)\);\s*if \(!res\.ok\) return \{ ok: false, error: res\.error \};/);
    expect(readSource("src/lib/services/publish-to-players.ts")).toMatch(/const told = await tournamentStatusNow\(eventId\);\s*if \(!told\) return \{ ok: false, error: "This tournament could not be found\." \};\s*const answer = publishToPlayers\(\{[^}]*launchRefusal: told\.status\.refusals\.launch[^}]*\}\);\s*if \(!answer\.ok\) return \{ ok: false, error: answer\.refusal \};/);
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
    // `publishToPlayers` is a public endpoint. Its refusals name this
    // tournament's rounds and screens, so they must be behind the gate: the
    // Organizer's, for the tournament ON SCREEN (`adminForPress`, S4).
    const src = readSource("src/app/actions/tournament.ts");
    const from = src.slice(src.indexOf("export async function publishToPlayers("));
    const body = from.slice(0, from.indexOf("\n}\n"));
    const gate = body.indexOf("await adminForPress(shownEventId, ");
    const act = body.indexOf("await publishToPlayersNow(gate.eventId, ");
    expect(gate).toBeGreaterThan(-1);
    expect(act, "publishing reads setup before the organizer gate").toBeGreaterThan(gate);
    expect(body.slice(gate, act)).toMatch(/if \("error" in gate\) return \{ ok: false, error: gate\.error \}/);
    // Nothing but the shown id is taken from the caller.
    expect(body).toMatch(/^export async function publishToPlayers\(shownEventId: string\)/);
    // The status door never launches (F2).
    const status = src.slice(src.indexOf("export async function setEventStatus("));
    const statusBody = status.slice(0, status.indexOf("\nexport ", 1));
    expect(statusBody.length).toBeGreaterThan(100);
    expect(statusBody, "setEventStatus launches again: publishing has one door").not.toMatch(/publishToPlayersNow\(/);
  });
});

/**
 * PUBLISHING HAS ONE DOOR AND ONE BODY (S4, the Principal Engineer's design, section 4). A second caller of the service, a second
 * writer of "live", or a second place that shows a tee sheet is a publish that skips the gate, the rule or the notice.
 */
describe("publishing is done in one place", () => {
  const files = walk("src").map((f) => ({ f, src: readSource(f) }));
  const where = (re: RegExp) => files.filter(({ src }) => re.test(src)).map(({ f }) => f).sort();

  it("publishToPlayersNow is called by the Organizer's door and nothing else, once", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const calls = files.filter(({ f }) => f !== "src/lib/services/publish-to-players.ts").flatMap(({ f, src }) => [...src.matchAll(/\bpublishToPlayersNow\(/g)].map(() => f));
    expect(calls).toEqual(["src/app/actions/tournament.ts"]);
  });

  /** A prisma write whose data takes a tournament live and stamps it: what launching is. */
  const GOES_LIVE = /\bdata:\s*\{[^{}]*\bstatus:\s*"live"[^{}]*\blaunchedAt\b/;
  it("only the service takes a tournament live", () => {
    // The demo club is built live from nothing (`demo-club.ts`), never published by a person.
    expect(where(GOES_LIVE).filter((f) => !/demo/.test(f))).toEqual(["src/lib/services/publish-to-players.ts"]);
  });

  /** A write that SHOWS a sheet, the flag literally true. */
  const SHOWS_A_SHEET = /\bdata:\s*\{[^{}]*\bteeSheetPublished:\s*true\b/;
  it("only the service shows a sheet outright; Tee times shows and hides one through its one conditional write", () => {
    expect(where(SHOWS_A_SHEET).filter((f) => !/demo/.test(f))).toEqual(["src/lib/services/publish-to-players.ts"]);
    expect(where(/\bteeSheetPublished:\s*show\b/)).toEqual(["src/app/actions/tee-sheet.ts"]);
  });

  it("CONTROL: a second writer of either would be seen", () => {
    expect(GOES_LIVE.test('await prisma.event.update({ where: { id }, data: { status: "live", launchedAt: new Date() } });')).toBe(true);
    expect(SHOWS_A_SHEET.test("await prisma.stage.update({ where: { id }, data: { teeSheetPublished: true } });")).toBe(true);
    expect(GOES_LIVE.test('where: { status: "live" }')).toBe(false);
  });
});
