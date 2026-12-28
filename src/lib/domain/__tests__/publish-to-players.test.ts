import { describe, it, expect } from "vitest";
import {
  leftOffWarning,
  publishedSaid,
  publishToPlayers,
  sheetsThePressPublishes,
  PUBLISH_NO_SHEET_SAVED,
  PUBLISH_SENDS_NOTHING,
  PUBLISH_SENDS_TEE_TIMES,
  PUBLISH_SHEETS_ALREADY_OUT,
  type PublishRound,
} from "../publish-to-players";
import { ALREADY_LAUNCHED, tournamentStatus } from "../tournament-status";
import { facts, round } from "./tournament-facts-fixtures";

/**
 * PUBLISH TO PLAYERS: THE RULE (S4 slice 1; the Principal Engineer's design, sections 2, 4 and 7).
 *
 * Worked by hand, never by calling the function to get the expectation. Four rounds, one of each kind the rule meets:
 *
 *   id   label     teeSheetSaved  teeSheetPublished   the rule's verdict, by hand
 *   r1   Round 1   true           false               saved, not shown   -> PUBLISHED by the press
 *   r2   Round 2   false          false               a stroke round with no sheet -> in noSheet ("its times wait")
 *   r3   Round 3   null           false               no sheet question (players arrange their own) -> in NEITHER list
 *   r4   Round 4   true           false               saved, not shown   -> PUBLISHED by the press
 *
 *   publishSheets = [r1 "Round 1", r4 "Round 4"]      (play order; "every saved sheet", design section 2)
 *   noSheet       = ["Round 2"]
 *   tells         = teeTimes "Tee times go out for Round 1 and Round 4. Round 2 has no tee sheet saved, so its times wait."
 *                   message  PUBLISH_SENDS_TEE_TIMES
 *
 * A sheet already shown before the press (r5: saved, published) is in neither list: its players were told when it
 * went out, and telling them again is the double notice the service's conditional writes also refuse.
 *
 * Refusals: the machine's launch refusal is passed through WORD FOR WORD, and wins over everything; a tournament already
 * launched ("live", "completed") with no refusal given is refused as `ALREADY_LAUNCHED`, the machine's own sentence.
 * Never a third spelling.
 *
 *   npx vitest run src/lib/domain/__tests__/publish-to-players.test.ts
 */

const r = (id: string, n: number, teeSheetSaved: boolean | null, teeSheetPublished = false): PublishRound => ({
  id,
  label: `Round ${n}`,
  teeSheetSaved,
  teeSheetPublished,
});

const FOUR = [r("r1", 1, true), r("r2", 2, false), r("r3", 3, null), r("r4", 4, true)];

describe("may it be pressed", () => {
  it("passes the machine's launch refusal through word for word, before anything else", () => {
    const said = "Add at least two players before launching — a match needs two sides.";
    expect(publishToPlayers({ status: "draft", launchRefusal: said, rounds: FOUR })).toEqual({ ok: false, refusal: said });
    // Even on a launched tournament, the machine's words win: it is the machine that knows why.
    expect(publishToPlayers({ status: "live", launchRefusal: said, rounds: FOUR })).toEqual({ ok: false, refusal: said });
  });

  it("refuses a tournament already launched in the machine's own sentence", () => {
    for (const status of ["live", "completed"]) {
      expect(publishToPlayers({ status, launchRefusal: null, rounds: FOUR }), status).toEqual({ ok: false, refusal: ALREADY_LAUNCHED });
    }
  });

  it("reads the refusal the machine gives, never its own: a live tournament through tournamentStatus", () => {
    const f = facts({ status: "live", rounds: [round({ id: "s1", position: 0 })] });
    const refusal = tournamentStatus(f).refusals.launch;
    expect(refusal, "the machine no longer refuses a live tournament's launch").toBe(ALREADY_LAUNCHED);
    expect(publishToPlayers({ status: f.status, launchRefusal: refusal, rounds: f.rounds })).toEqual({ ok: false, refusal: ALREADY_LAUNCHED });
  });
});

describe("which sheets the press publishes", () => {
  it("every saved sheet not yet shown, in play order; a bare round is in noSheet; a round with no sheet question in neither", () => {
    const answer = publishToPlayers({ status: "draft", launchRefusal: null, rounds: FOUR });
    expect(answer).toEqual({
      ok: true,
      publishSheets: [
        { id: "r1", label: "Round 1" },
        { id: "r4", label: "Round 4" },
      ],
      noSheet: ["Round 2"],
      tells: [
        { key: "teeTimes", text: "Tee times go out for Round 1 and Round 4. Round 2 has no tee sheet saved, so its times wait." },
        { key: "message", text: PUBLISH_SENDS_TEE_TIMES },
      ],
    });
  });

  it("a sheet already published is not published again, and is not 'no sheet'", () => {
    const answer = publishToPlayers({ status: "draft", launchRefusal: null, rounds: [r("r1", 1, true), r("r5", 2, true, true)] });
    expect(answer.ok && answer.publishSheets).toEqual([{ id: "r1", label: "Round 1" }]);
    expect(answer.ok && answer.noSheet).toEqual([]);
    expect(answer.ok && answer.tells[0]).toEqual({ key: "teeTimes", text: "Tee times go out for Round 1." });
  });

  it("the selection is ONE function, and the answer's list is exactly it (so narrowing it is one line)", () => {
    expect(sheetsThePressPublishes(FOUR).map((x) => x.id)).toEqual(["r1", "r4"]);
    const answer = publishToPlayers({ status: "draft", launchRefusal: null, rounds: FOUR });
    expect(answer.ok && answer.publishSheets.map((s) => s.id)).toEqual(sheetsThePressPublishes(FOUR).map((x) => x.id));
  });
});

describe("what players are told", () => {
  it("nothing saved: tee times are not out, and no message goes", () => {
    const answer = publishToPlayers({ status: "draft", launchRefusal: null, rounds: [r("r2", 1, false)] });
    expect(answer).toEqual({
      ok: true,
      publishSheets: [],
      noSheet: ["Round 1"],
      tells: [
        { key: "teeTimes", text: PUBLISH_NO_SHEET_SAVED },
        { key: "message", text: PUBLISH_SENDS_NOTHING },
      ],
    });
  });

  it("every sheet already shown: says so, and no message goes", () => {
    const answer = publishToPlayers({ status: "draft", launchRefusal: null, rounds: [r("r5", 1, true, true)] });
    expect(answer.ok && answer.tells).toEqual([
      { key: "teeTimes", text: PUBLISH_SHEETS_ALREADY_OUT },
      { key: "message", text: PUBLISH_SENDS_NOTHING },
    ]);
  });

  it("no sheet question at all (players arrange their own matches): nothing about tee times", () => {
    const answer = publishToPlayers({ status: "draft", launchRefusal: null, rounds: [r("r3", 1, null), r("r6", 2, null)] });
    expect(answer).toEqual({ ok: true, publishSheets: [], noSheet: [], tells: [{ key: "message", text: PUBLISH_SENDS_NOTHING }] });
  });

  it("two rounds waiting are named together", () => {
    const answer = publishToPlayers({ status: "draft", launchRefusal: null, rounds: [r("a", 1, true), r("b", 2, false), r("c", 3, false)] });
    expect(answer.ok && answer.tells[0].text).toBe("Tee times go out for Round 1. Round 2 and Round 3 have no tee sheet saved, so their times wait.");
  });
});

/** WHO IS LEFT OFF (the Golf Product Lead, 9 Dec, point 4): named, as a warning the press goes ahead over. */
describe("players a sheet going out leaves with no tee time", () => {
  it("names them, round by round, with the screen that puts it right; nobody left off says nothing", () => {
    expect(leftOffWarning([], "Tee times")).toBeNull();
    expect(leftOffWarning([{ label: "Round 1", names: [] }], "Tee times")).toBeNull();
    expect(leftOffWarning([{ label: "Round 1", names: ["zz Ilsa"] }, { label: "Round 2", names: [] }], "Tee times")).toEqual({
      says: "Round 1's tee sheet leaves out zz Ilsa, so that player has no tee time.",
      fix: "Place them on Tee times",
      href: "/foursomes",
      screen: "Tee times",
      afterLaunch: "open",
    });
    expect(leftOffWarning([{ label: "", names: ["zz Ilsa", "zz Teo"] }], "Tee times")?.says).toBe("The tee sheet leaves out zz Ilsa and zz Teo, so they have no tee time.");
  });
});

/** WHAT THE SCREEN SAYS AFTERWARDS is what was done, never what was asked: "published" only where a sheet moved. */
describe("what is said once it is done", () => {
  it("names the rounds whose times this press put out", () => {
    expect(publishedSaid([{ label: "Round 1" }, { label: "Round 4" }], FOUR)).toBe("Published to players. Tee times are out for Round 1 and Round 4.");
    expect(publishedSaid([{ label: "" }], [r("r1", 1, true, true)])).toBe("Published to players. Tee times are out.");
  });
  it("nothing put out: already out, none saved, or no sheet question, each in its own words", () => {
    expect(publishedSaid([], [r("r1", 1, true, true)])).toBe("Published to players. Tee times were already out.");
    expect(publishedSaid([], [r("r1", 1, false)])).toBe("Published to players. No tee sheet is saved yet, so nobody has a tee time.");
    expect(publishedSaid([], [r("r1", 1, null)])).toBe("Published to players.");
  });
});

/**
 * A SHEET WITH ANYBODY UNPLACED IS NOT SENT, AND NEVER REFUSES THE PRESS (M1; written before the build, 28 Dec 2026; Golf Product
 * Lead, ruling 1 of that day: "no sheet is shown to players while anybody in the round's field has no group ... the launch itself
 * is never refused"). The round's new fact is `teeSheetUnplaced`: how many of its field a saved, unshown sheet gives no group.
 * RED before M1 unless a row says GREEN (by reading; nothing was run where these were written).
 */
describe("a saved sheet with players in no group stays unsent", () => {
  const part = { ...r("r1", 1, true), teeSheetUnplaced: 3 };
  const whole = { ...r("r2", 2, true), teeSheetUnplaced: 0 };

  it("the one list leaves it out and keeps the whole one: of Round 1 (3 unplaced) and Round 2 (none), only Round 2 goes", () => {
    expect(sheetsThePressPublishes([part, whole]).map((x) => x.id)).toEqual(["r2"]);
  });
  it("GREEN: with nobody unplaced both go, in play order (the control)", () => {
    expect(sheetsThePressPublishes([{ ...part, teeSheetUnplaced: 0 }, whole]).map((x) => x.id)).toEqual(["r1", "r2"]);
  });
  it("the press is still allowed, publishes no sheet, promises no tee times and sends no message", () => {
    const answer = publishToPlayers({ status: "draft", launchRefusal: null, rounds: [part] });
    expect(answer).toMatchObject({ ok: true, publishSheets: [] });
    if (!answer.ok) return;
    expect(answer.tells.find((t) => t.key === "message")?.text).toBe(PUBLISH_SENDS_NOTHING);
    expect(answer.tells.map((t) => t.text).join(" ")).not.toContain("go out");
  });
  it("the dialog's line says the times are not sent and how many have no group, then the names", () => {
    const three = leftOffWarning([{ label: "Round 1", names: ["zz Cato", "zz Edda", "zz Lorcan"] }], "Tee times");
    expect(three?.says.startsWith("Round 1's tee times are not sent yet: 3 players have no group.")).toBe(true);
    for (const name of ["zz Cato", "zz Edda", "zz Lorcan"]) expect(three?.says).toContain(name);
    const one = leftOffWarning([{ label: "Round 1", names: ["zz Cato"] }], "Tee times");
    expect(one?.says.startsWith("Round 1's tee times are not sent yet: 1 player has no group.")).toBe(true);
    expect(one?.says).not.toContain("leaves out");
  });
  it("GREEN: a sheet that leaves nobody out says nothing", () => {
    expect(leftOffWarning([{ label: "Round 1", names: [] }], "Tee times")).toBeNull();
  });
});
