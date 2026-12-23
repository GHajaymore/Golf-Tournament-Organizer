import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * THE CLUB, AS THE GOLF PRODUCT LEAD'S RULING SAYS IT ANSWERS, for the one door these rows press (`setStageAllowance`). Not the
 * app's door: its own route, worked from the ruling of 22 Dec 2026, rule 2, rule 4 and "Piece D, Fable" 7a, so a screen that sends
 * the wrong "saw" is caught by what the club ends on, and the words beside the box are the ruling's.
 *
 *   rule 4   the figure IN FORCE asked again (the recommendation over a round already on it): Saved, nothing written
 *   rule 2   otherwise a press that saw a figure the club no longer holds is refused, naming the figure in force, and hands back the
 *            figure held (`changed`), which is what the person has now seen
 *   else     stored
 *
 * Every other door these screens could press is answered yes and never changes `held`.
 */
const club = vi.hoisted(() => {
  const state = { held: 100, recommended: 95, presses: [] as unknown[][] };
  const inForce = (figure: number) => (figure > 0 ? figure : state.recommended);
  const sawOf = (press: unknown): number | undefined => {
    if (!press || typeof press !== "object" || !("saw" in press)) return undefined;
    const said = (press as { saw?: Record<string, unknown> }).saw?.allowance;
    return said === undefined ? undefined : Number(said);
  };
  const setStageAllowance = async (...args: unknown[]) => {
    state.presses.push(args);
    const percent = Number(args[1]);
    const saw = sawOf(args[3]);
    if (inForce(percent) === inForce(state.held)) return { ok: true };
    if (saw !== undefined && saw !== state.held) {
      const pressed = percent > 0 ? `You typed ${percent}%: type it again to replace it.` : `You pressed Back to ${state.recommended}%: press it again to replace it.`;
      return { ok: false, error: `Changed to ${inForce(state.held)}% on another screen. ${pressed}`, changed: { allowance: state.held } };
    }
    state.held = percent;
    return { ok: true };
  };
  const doors = (own: Record<string, unknown> = {}) =>
    new Proxy({} as Record<string, unknown>, {
      has: () => true,
      get: (_t, key) => {
        if (typeof key !== "string" || key === "then") return undefined;
        return key in own ? own[key] : async () => ({ ok: true });
      },
    });
  return { state, setStageAllowance, doors };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/stages",
  redirect: () => {},
  notFound: () => {},
}));
vi.mock("@/components/scope-lock-focus", () => ({ SCOPE_LOCK_BANNER_ID: "scope-lock-banner", focusScopeLockBanner: () => {} })); // it watches the page
vi.mock("@/lib/bring-into-view", async (original) => ({ ...(await original<typeof import("@/lib/bring-into-view")>()), bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/app/actions/teams", () => club.doors({ setStageAllowance: club.setStageAllowance }));
// The team panel's "Scores are entered as" press (`RoundScoreInput`): answered yes. The rounds fixture reads no row.
vi.mock("@/app/actions/tournament", () => club.doors());
vi.mock("@/lib/db", () => ({ prisma: {} }));

import { RoundAllowance } from "@/components/RoundAllowance";
import { RoundTeamScoring } from "@/components/RoundTeamScoring";
import { round, stagesOf } from "./rounds-card-fixture";
import { seenIn } from "./a-press-says-what-it-saw";
import { buttonSaying, byLabel, draw, pressButton, settled, type Screen } from "./untouched-money-box-harness";

/**
 * PIECE D'S CURE, FINDING 1 (the Principal Engineer's review of 50f807881, 23 Dec 2026): "BACK TO N%" SAYS IT SAW THE FIGURE THE
 * EDITOR WAS OPENED WITH, NEVER THE ROW AS IT IS AT THE PRESS. Hard cases written before the correction, by the Test Engineer, not
 * the builder.
 *
 * Golf, 22 Dec, Q2: "'Saw' means the figure the box showed when they began". Piece D 7a: "Back to 95%" over a newer figure the
 * person did not see is refused, like a Clear, and "the press travels with the figure the line showed". The editor's box is filled
 * when Change is opened and does not follow a redraw, so after another screen stores 90 and this screen is redrawn, the box still
 * reads 100: what the person saw is 100, and that is what the press must say. Said as 90 (the live row), the club takes 90 as seen
 * and the recommendation is stored over a 90% nobody showed them: every playing handicap in the round moves with no word.
 *
 *   F1-RA   the individual round's line (`RoundAllowance`): opened at 100, redrawn at 90, Back to 95%: says it saw 100; 90 kept
 *           and the line says so; pressed again (AL-B2), having been shown 90: stored
 *   F1-RT   the team round's panel (`RoundTeamScoring`, a four-ball): the same, Back to 85%
 *   F1-C    controls (F1-C on the line, F1-CT on the panel), green before and after: Change opened AFTER the redraw (the person
 *           saw 90): Back is stored at once
 *
 * The figures (worked by hand, the Rules of Handicapping, Appendix C): an individual stroke round recommends 95%; a four-ball at
 * stroke play 85%. The arithmetic of what a player then plays off is the audit file's (`piece-d-cure-hard-cases.audit.test.ts`).
 *
 * RED on 50f807881: F1-RA and F1-RT, at their first `seenIn` (the press says 90, the live row). Planted fault for the cure:
 * `opened.current` put back to the prop in `sawNow` / `allowanceSaw`.
 *
 *   npx vitest run piece-d-cure-hard-cases
 */

const ALLOWANCE_BOX = "Handicap allowance percent";
const line = (figure: number) => <RoundAllowance stageId="s1" info={{ allowance: figure, recommended: 95, overridden: true }} />;
const team = (share: number) => <RoundTeamScoring stageId="r1" info={stagesOf([round(1, { format: "Four-Ball", share })])[0].teamScoring!} />;

let screen: Screen;
beforeEach(() => {
  club.state.presses.length = 0;
});
afterEach(() => {
  screen?.close();
});

describe("F1 Back to N% says what the editor was opened with (an individual round's line)", () => {
  it("F1-RA A opens Change at 100%; B stores 90% and A's screen is redrawn; A presses Back to 95%: the press says 100, B's 90% is kept and the line says so; pressed again: stored", async () => {
    club.state.held = 100;
    club.state.recommended = 95;
    screen = await draw(line(100));
    await pressButton(screen, buttonSaying(screen, "Change"));
    club.state.held = 90;
    screen.show(line(90));
    await settled();
    expect(byLabel(screen, ALLOWANCE_BOX).props.value, "STAGING: the editor's box followed the redraw, so A did see 90 and this proves nothing").toBe("100");

    await pressButton(screen, buttonSaying(screen, "Back to 95%"));
    const [press] = club.state.presses;
    expect(press?.[1], "Back to 95% did not send the recommendation (0)").toBe(0);
    expect(seenIn(press ?? [], "allowance"), "Back to 95% said it saw the 90% another screen stored, read off the row at the press, though A's box still read 100").toBe(100);
    expect(club.state.held, "the recommendation was stored over B's 90%, which A never saw").toBe(90);
    expect(screen.text(), "the line beside the box does not say what changed").toContain("Changed to 90% on another screen.");

    // AL-B2: shown 90 by the refusal, A presses again: stored, never refused a second time.
    await pressButton(screen, buttonSaying(screen, "Back to 95%"));
    expect(seenIn(club.state.presses[1] ?? [], "allowance"), "the second press does not say the 90% the refusal showed").toBe(90);
    expect(club.state.held, "pressed again over the 90% A was shown, it was not stored").toBe(0);
  });

  it("F1-C A opens Change only after B's 90% is drawn; Back to 95%: the press says 90 and is stored at once", async () => {
    club.state.held = 90;
    club.state.recommended = 95;
    screen = await draw(line(90));
    await pressButton(screen, buttonSaying(screen, "Change"));
    await pressButton(screen, buttonSaying(screen, "Back to 95%"));
    expect(seenIn(club.state.presses[0] ?? [], "allowance")).toBe(90);
    expect(club.state.held, "A saw 90 and pressed Back to 95%, and it was not stored").toBe(0);
  });
});

describe("F1 Back to N% says what the editor was opened with (a team round's panel)", () => {
  it("F1-RT a four-ball at 100%: A opens Change; B stores 90% and the panel is redrawn; A presses Back to 85%: the press says 100, B's 90% is kept; pressed again: stored", async () => {
    club.state.held = 100;
    club.state.recommended = 85;
    screen = await draw(team(100));
    await pressButton(screen, buttonSaying(screen, "Change"));
    club.state.held = 90;
    screen.show(team(90));
    await settled();
    expect(byLabel(screen, ALLOWANCE_BOX).props.value, "STAGING: the panel's box followed the redraw, so A did see 90 and this proves nothing").toBe("100");

    await pressButton(screen, buttonSaying(screen, "Back to 85%"));
    const [press] = club.state.presses;
    expect(press?.[1], "Back to 85% did not send the recommendation (0)").toBe(0);
    expect(seenIn(press ?? [], "allowance"), "Back to 85% said it saw the 90% another screen stored, read off the row at the press, though A's box still read 100").toBe(100);
    expect(club.state.held, "the four-ball's recommendation was stored over B's 90%, which A never saw").toBe(90);
    expect(screen.text(), "the line beside the box does not say what changed").toContain("Changed to 90% on another screen.");

    await pressButton(screen, buttonSaying(screen, "Back to 85%"));
    expect(seenIn(club.state.presses[1] ?? [], "allowance"), "the second press does not say the 90% the refusal showed").toBe(90);
    expect(club.state.held, "pressed again over the 90% A was shown, it was not stored").toBe(0);
  });

  it("F1-CT a four-ball: A opens Change only after B's 90% is drawn; Back to 85%: the press says 90 and is stored at once", async () => {
    club.state.held = 90;
    club.state.recommended = 85;
    screen = await draw(team(90));
    await pressButton(screen, buttonSaying(screen, "Change"));
    await pressButton(screen, buttonSaying(screen, "Back to 85%"));
    expect(seenIn(club.state.presses[0] ?? [], "allowance")).toBe(90);
    expect(club.state.held, "A saw 90 and pressed Back to 85%, and it was not stored").toBe(0);
  });
});
