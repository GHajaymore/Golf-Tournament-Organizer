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
 * A round scored by a split (`split`, "60 / 40"; the ruling of 23 Dec 2026, "The allowance refusal on Best Ball and split
 * rounds"): with no committee figure the split is in force, never a flat figure, so it equals no figure typed; a refusal names
 * it ("the 60 / 40 split"), Back is "Back to the split", and a figure typed over it is "not saved", never "type it again".
 *
 * Every other door these screens could press is answered yes and never changes `held`.
 */
const club = vi.hoisted(() => {
  const state = { held: 100, recommended: 95, split: null as string | null, presses: [] as unknown[][] };
  const inForce = (figure: number) => (figure > 0 ? `${figure}%` : state.split !== null ? `the ${state.split} split` : `${state.recommended}%`);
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
      const splitHeld = state.held === 0 && state.split !== null;
      const typed = splitHeld ? `Your ${percent}% was not saved.` : `You typed ${percent}%: type it again to replace it.`;
      const back = state.split !== null ? "the split" : `${state.recommended}%`;
      const pressed = percent > 0 ? typed : `You pressed Back to ${back}: press it again to replace it.`;
      return { ok: false, error: `Changed to ${inForce(state.held)} on another screen. ${pressed}`, changed: { allowance: state.held } };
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
import { buttonSaying, byLabel, draw, pressButton, settled, typeInto, type Screen } from "./untouched-money-box-harness";
import { saysChangedElsewhere } from "@/lib/domain/seen-figure";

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
 * `opened.current` put back to the prop in what the press shows the club (`send` / `sendAllowance`).
 *
 *   F4c-s   Teams & pairs, Greensomes at a flat 50%: A types 45%, B has gone back to the split, Save is refused; the panel is
 *           redrawn on the split, which draws no flat box: the refusal's line is still said, nothing on the panel says "type it
 *           again" (the Golf Product Lead's ruling of 23 Dec 2026, rule 3), and the screens' reader of a refusal
 *           (`saysChangedElsewhere`) knows the split's new ending. RED on cd437e1a2 at that last: its pattern wants "You typed".
 *           Planted fault: the line drawn only beside the box (`qa-breaks-piece-d-split-words-2026-12-23.json`).
 *
 *   npx vitest run piece-d-cure-hard-cases
 */

const ALLOWANCE_BOX = "Handicap allowance percent";
const line = (figure: number) => <RoundAllowance stageId="s1" info={{ allowance: figure, recommended: 95, overridden: true }} />;
const team = (share: number) => <RoundTeamScoring stageId="r1" info={stagesOf([round(1, { format: "Four-Ball", share })])[0].teamScoring!} />;
/** Appendix C, greensomes: 60% of the lower course handicap, 40% of the higher. */
const GREENSOMES_SPLIT = [60, 40];
/** What the format stores as its flat figure (`formats.ts`), never used in the arithmetic while the split is in force. */
const GREENSOMES_FLAT = 100;
/** The panel as Teams & pairs draws it: the split shown (its loader gives the format's shares), and the committee's flat figure, if any. */
const greensomes = (share: number) => (
  <RoundTeamScoring stageId="r1" info={{ ...stagesOf([round(1, { format: "Greensomes", share })])[0].teamScoring!, shares: GREENSOMES_SPLIT }} />
);
/** The ruling's sentence for a figure typed over a split back in force (23 Dec, question 1). */
const SPLIT_REFUSAL = "Changed to the 60 / 40 split on another screen. Your 45% was not saved.";
/** How many boxes on the screen carry this label (none is an answer here, where `byLabel` fails). */
const boxesLabelled = (screen: Screen, label: string) => screen.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("aria-label") === label).length;

let screen: Screen;
beforeEach(() => {
  club.state.presses.length = 0;
  club.state.split = null;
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

describe("F4c-s a split round's refusal on Teams & pairs: nobody is told to type again where there is no box", () => {
  it("F4c-s Greensomes at a flat 50%: A types 45%; B has gone back to the split; Save is refused and the panel redrawn on the split: the line is said, the box is gone, nothing says type it again", async () => {
    club.state.held = 50;
    club.state.recommended = GREENSOMES_FLAT;
    club.state.split = GREENSOMES_SPLIT.join(" / ");
    screen = await draw(greensomes(50));
    await pressButton(screen, buttonSaying(screen, "Change"));
    await typeInto(byLabel(screen, ALLOWANCE_BOX), "45");
    club.state.held = 0;
    await pressButton(screen, buttonSaying(screen, "Save"));
    const [press] = club.state.presses;
    expect(press?.[1], "Save did not send the 45% typed").toBe(45);
    expect(seenIn(press ?? [], "allowance"), "the press did not say the flat 50% the box was opened with").toBe(50);
    expect(club.state.held, "45% was stored over the split B went back to, which A never saw").toBe(0);

    // The redraw the refusal brings: the split in force, no committee figure, so the panel draws no flat line and no box.
    screen.show(greensomes(0));
    await settled();
    expect(boxesLabelled(screen, ALLOWANCE_BOX), "STAGING: the redrawn panel still draws the allowance box, so this proves nothing").toBe(0);
    expect(screen.text(), "the refusal's line went with the box: A is never told the 45% was not saved").toContain(SPLIT_REFUSAL);
    expect(screen.text(), "the panel tells A to type again where no box is drawn (23 Dec, rule 3)").not.toMatch(/type it again/i);
    expect(saysChangedElsewhere(SPLIT_REFUSAL), "the screens' reader of a refusal does not know the split's ending, so a screen handed no `changed` throws the line away").toBe(true);
  });
});
