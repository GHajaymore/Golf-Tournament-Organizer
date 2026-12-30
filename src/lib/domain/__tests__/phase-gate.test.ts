import { describe, it, expect } from "vitest";
import { launchRefusal, finishRefusal, teesRefusal } from "../phase-gate";
import { readSource } from "../../__tests__/source";
import { screenName } from "../../nav";

/** Setup that refuses nothing: sides, a cup, draws and tees all as they should be. */
const SET_UP = { noSides: false, cupTeams: null, undrawn: [], flightsMade: true, teesOwed: null, courseOwed: null } as const;

/**
 * GUIDE WITHIN A PHASE, GATE BETWEEN THEM.
 *
 * The steps inside setting up stay reachable in any order — `setup-flow.ts`
 * decided that deliberately and says why: "an organizer setting up their ninth
 * tournament of the season knows exactly which screen they want and a wizard
 * that will not let them go there is worse than no wizard."
 *
 * The transitions BETWEEN phases had no check at all. `publishToPlayers` read
 * nothing before going live, and going live clears `configUnlocked` — so a
 * tournament with no rounds and nobody entered would publish itself to its
 * field AND lock its own configuration, leaving the organizer to unlock the
 * thing they had just locked in order to build the tournament they had just
 * published.
 */

describe("going live", () => {
  it("refuses a tournament with nothing to play", () => {
    const r = launchRefusal({ ...SET_UP,  playingRounds: 0, confirmed: 12, dated: true, missingCards: [], unscorable: [] });
    expect(r).toContain("no rounds");
    // Every refusal names the screen that fixes it.
    expect(r).toContain("Rounds & formats");
  });

  it("refuses a tournament with nobody to play it", () => {
    const r = launchRefusal({ ...SET_UP,  playingRounds: 2, confirmed: 0, dated: true, missingCards: [], unscorable: [] });
    expect(r).toContain("Nobody is entered yet");
    expect(r).toContain("Entries");
  });

  it("allows the ordinary case", () => {
    expect(launchRefusal({ ...SET_UP,  playingRounds: 1, confirmed: 1, dated: true, missingCards: [], unscorable: [] })).toBeNull();
  });

  it("does not demand flights or a venue", () => {
    /**
     * THE MINIMUM, not a checklist of good practice.
     *
     * A medal has no flights and never will. "No fixed course — players
     * choose" is a real answer to the venue question. A gate that asked for
     * either would refuse tournaments that are perfectly ready, which is the
     * failure mode the course-card rules are written about — "a guard that
     * refuses a real golf course is worse than no guard".
     */
    expect(launchRefusal({ ...SET_UP,  playingRounds: 1, confirmed: 40, dated: true, missingCards: [], unscorable: [] })).toBeNull();
  });

  it("does demand a date, which it did not until 2026-09-19", () => {
    /**
     * A DELIBERATE REVERSAL, so read this before restoring the old rule.
     *
     * The case above used to end "or a date", and the reasoning was that a
     * league fixing its dates a week at a time has none to give. Ajay's rule
     * on 2026-09-19: every tournament carries dates, and where they are not
     * settled they are TENTATIVE rather than absent.
     *
     * That answers the league objection rather than overruling it. The column
     * is free text, so "Thursdays, April to September" is a date, and
     * `datesTentative` is how the club says the committee has not fixed it.
     * What is refused is a tournament published to its members saying nothing
     * at all about when it is played — the first question every one of them
     * asks.
     *
     * A CASUAL ROUND IS NOT AFFECTED. It never reaches this gate: it is
     * created by `match-setup` with an expiry and is played the same day.
     * Casual stays casual.
     */
    const r = launchRefusal({ ...SET_UP,  playingRounds: 1, confirmed: 40, dated: false, missingCards: [], unscorable: [] });
    expect(r).toContain("no dates");
    // Every refusal names the screen that fixes it — by the name the sidebar
    // gives it, which this used to get wrong ("Tournament setup") — and this
    // one names the escape hatch too.
    expect(r).toContain(screenName("/event"));
    expect(r).toContain("tentative");
  });

  it("refuses a round its format cannot score, naming the round, the course and the fix (2026-09-28)", () => {
    // Score entry already refused this — on the first tee. Launch now says it
    // while the committee can still add the card.
    const r = launchRefusal({ ...SET_UP, 
      playingRounds: 2, confirmed: 40, dated: true,
      missingCards: [{ label: "Round 2", course: "zz-Ardmore" }], unscorable: [],
    });
    expect(r).toContain("Round 2 at zz-Ardmore needs its course card");
    expect(r).toContain("par and stroke index");
    expect(r).toContain("course library");
    // Two rounds are named together, in one sentence.
    const two = launchRefusal({ ...SET_UP, 
      playingRounds: 3, confirmed: 40, dated: true,
      missingCards: [{ label: "Round 1", course: "" }, { label: "Round 3", course: "zz-Links" }], unscorable: [],
    });
    expect(two).toContain("Round 1 and Round 3 at zz-Links need their course card");
  });

  it("refuses a round that cannot be scored in its format, and names it", () => {
    // 2026-10-16: a stroke round set to Match Play went live; its own card said
    // "This round cannot be scored as set".
    const r = launchRefusal({ ...SET_UP,  playingRounds: 1, confirmed: 40, dated: true, missingCards: [], unscorable: ["Round 1"] });
    expect(r).toContain("Round 1 cannot be scored in the format it is set to");
    expect(r).toContain("Rounds & formats");
    // CONTROL: the same tournament with the round fixed launches.
    expect(launchRefusal({ ...SET_UP,  playingRounds: 1, confirmed: 40, dated: true, missingCards: [], unscorable: [] })).toBeNull();
  });

  it("the setup guide asks the same card question as the Launch button", () => {
    // `SetupFacts.missingCards` is optional (many fixtures build one), so the
    // service building the REAL facts is pinned to pass it — otherwise the
    // guide says "take it live" over a Launch the action then refuses.
    // Since PR 2 of the state machine the real facts are the setup side of the
    // one facts read: it asks `roundsMissingCards` per tournament, and
    // the machine reads it from there. Since PR 9a the guide and the Launch
    // dialog are one read: the rail (`setupRailFor`) is the machine's flow on
    // those facts, and the dialog is its `.launch`.
    expect(readSource("src/lib/services/tournament-status.ts")).toMatch(/const facts = await setupSideFactsFor\(eventId\);\s*return facts \? setupFlowOf\(facts\) : null;/);
    const facts = readSource("src/lib/services/tournament-facts.ts");
    // `db`: inside a transaction it is asked of the rows that transaction has written, as every other read here is.
    expect(facts).toContain("await roundsMissingCards(id, db)");
    expect(facts).toContain("missingCards: missing.get(id) ?? []");
    expect(readSource("src/lib/domain/tournament-status.ts")).toContain("missingCards: f.missingCards");
  });

  it("takes whitespace as no date at all", () => {
    // The gate reads `!!dates.trim()` at the call site; a space is not an answer.
    expect(launchRefusal({ ...SET_UP,  playingRounds: 1, confirmed: 1, dated: false, missingCards: [], unscorable: [] })).not.toBeNull();
  });
});

describe("declaring it finished", () => {
  it("refuses while results are still waiting to be signed off — cards or matches", () => {
    const r = finishRefusal({ pendingConfirmations: 3, disputed: 0 });
    expect(r).toContain("3 results are still waiting");
    expect(r).toContain("Score entry");
  });

  it("says it in the singular for one result", () => {
    const r = finishRefusal({ pendingConfirmations: 1, disputed: 0 });
    expect(r).toContain("1 result is still waiting");
    expect(r).toContain("Approve or correct it");
  });

  it("allows a tournament with nothing outstanding", () => {
    expect(finishRefusal({ pendingConfirmations: 0, disputed: 0 })).toBeNull();
  });

  it("refuses while a result is disputed, even with nothing to sign off", () => {
    /**
     * The hole this closes. Disputes are deliberately out of the sign-off
     * queue, and this gate read only the queue — so with every other card
     * approved, a tournament could be finished and its standings published as
     * final over a card somebody had said was wrong. Rule 20.2b: the
     * Committee decides, and only then is the result final.
     */
    const r = finishRefusal({ pendingConfirmations: 0, disputed: 1 });
    expect(r, "finished over a disputed result").not.toBeNull();
    expect(r).toContain("1 result is disputed");
    expect(r, "a dispute is settled, not approved").not.toContain("Approve");
  });

  it("names the dispute first when both are outstanding", () => {
    // Different remedy: approving the queue does not settle a dispute, so
    // leading with the queue would send the organizer to the wrong fix.
    const r = finishRefusal({ pendingConfirmations: 2, disputed: 3 });
    expect(r).toContain("3 results are disputed");
  });

  it("does not refuse a tournament nobody played", () => {
    /**
     * A club that abandons a day to weather has to be able to close it. A gate
     * insisting on scores would be the app arguing with the weather, and there
     * is no remedy to name — which is the test of whether a refusal is fair.
     */
    expect(finishRefusal({ pendingConfirmations: 0, disputed: 0 })).toBeNull();
  });
});

describe("where the gates are enforced", () => {
  /**
   * BOTH ENDS, and neither is load-bearing alone. A disabled button stops
   * nobody — a `"use server"` export is a public HTTP endpoint — and an action
   * that refuses silently makes the organizer press a thing to discover it
   * will not work.
   */
  it("is checked inside the actions, not only on the screen", () => {
    const actions = readSource("src", "app", "actions", "tournament.ts");
    // Since the state machine's PR 4 both actions ask the machine, as the
    // dashboard's button does: launch its `refusals.launch` (the flow's own
    // verdict first), a status move `statusRequestOf` (its `refusals.complete`).
    // S4: the press to live is the service's, which refuses with the machine's answer put through the publish rule.
    const publish = readSource("src", "lib", "services", "publish-to-players.ts");
    expect(publish).toMatch(/launchRefusal: told\.status\.refusals\.launch/);
    expect(publish).toMatch(/if \(!answer\.ok\) return \{ ok: false, error: answer\.refusal \}/);
    expect(actions).toMatch(/const request = statusRequestOf\(told\.status, current\.status, status\);/);
    expect(actions).toMatch(/if \(request\.kind === "refuse"\) return \{ ok: false, error: request\.error \};/);
    // Both facts reach the machine's complete refusal from the live state, so
    // the endpoint cannot finish over a dispute the screen alone knew about.
    expect(readSource("src", "lib", "services", "tournament-facts.ts")).toMatch(
      /review: state\s*\?\s*\{ pendingConfirmations: state\.pendingConfirmations, disputed: state\.reviewing\.disputed \}/,
    );
    const machine = readSource("src", "lib", "domain", "tournament-status.ts");
    expect(machine).toMatch(/return st\.refusals\.complete \? \{ kind: "refuse", error: st\.refusals\.complete \}/);
    // And the refusal is returned rather than thrown away.
    expect(actions).toMatch(/if \(!res\.ok\) return \{ ok: false, error: res\.error \}/);
  });

  it("is checked on the screen too, from the same two functions", () => {
    /**
     * Since the state machine's PR 3 the screen asks the machine, which asks
     * the same two functions: its launch refusal is the flow's own verdict
     * (`launchCheck`, the builder `launchCheckFor` reads) and its complete
     * refusal is `finishRefusal` then `completingCheckFor`. The dashboard hands
     * the card the machine's answer (`statusCardOf`).
     */
    const dash = readSource("src", "app", "(app)", "dashboard", "page.tsx");
    expect(dash).toMatch(/await tournamentStatusFor\(session\.eventId, state\.today\)/);
    expect(dash).toMatch(/status=\{statusCardOf\(told\.facts, status\)\}/);
    const machine = readSource("src", "lib", "domain", "tournament-status.ts");
    expect(machine).toMatch(/finishRefusal\(\{ pendingConfirmations: f\.review\.pendingConfirmations, disputed: f\.review\.disputed \}\)/);
    expect(machine).toMatch(/const todayLaunch = flow\?\.launch \?\? null;/);
  });

  it("refuses the button in place and shows the reason, with the way out", () => {
    const bar = readSource("src", "components", "LifecycleBar.tsx");
    // A refusal known before the press is drawn by `RefusedAction` under the
    // button it refuses; that it reaches the screen is RENDERED in
    // `lifecycle-reason-shown.test.tsx`.
    expect(bar).toMatch(/isAdmin && action && !action\.enabled && \(\s*<RefusedAction/);
    expect(bar).toMatch(/reason=\{action\.disabledBecause \?\? ""\}/);
    expect(bar).toMatch(/wayOut=\{action\.wayOut\}/);
    // The live button is drawn only when the machine allows it.
    expect(bar).toMatch(/isAdmin && action && action\.enabled && action\.kind !== "draw"/);
  });

  it("only gates the transitions that change what the field sees", () => {
    /**
     * Moving from draft to "taking entries" is a club saying what it is doing.
     * Gating it would be the wizard this codebase decided against. The
     * machine's next actions are Launch, Complete, Reopen and the two ways
     * forward while live — never a status in between.
     */
    const machine = readSource("src", "lib", "domain", "tournament-status.ts");
    expect(machine).toMatch(/export type NextKind = "launch" \| "complete" \| "reopen" \| "draw" \| "schedule";/);
  });
});

describe("tees nobody chose (RD-39)", () => {
  const READY = { ...SET_UP, playingRounds: 2, confirmed: 8, dated: true, missingCards: [], unscorable: [] };
  const ROUNDS = [{ id: "r1", label: "Round 1" }, { id: "r2", label: "Round 2" }];

  it("refuses in the ruled words, and names the rounds only where the round's own tees are asked for", () => {
    expect(teesRefusal(null)).toBeNull();
    expect(launchRefusal({ ...READY, teesOwed: { rounds: ROUNDS, on: "event" } })).toBe("Choose the tees first. Handicaps are worked from the tees played.");
    expect(launchRefusal({ ...READY, teesOwed: { rounds: ROUNDS.slice(1), on: "round" } })).toBe("Choose the tees for Round 2 first. Handicaps are worked from the tees played.");
    expect(launchRefusal({ ...READY, teesOwed: { rounds: ROUNDS, on: "round" } })).toBe("Choose the tees for Round 1 and Round 2 first. Handicaps are worked from the tees played.");
    expect(launchRefusal(READY)).toBeNull();
  });

  it("comes last: a round with no card to score against is said first, since its course is what gets chosen next", () => {
    const owed = { rounds: ROUNDS, on: "event" as const };
    expect(launchRefusal({ ...READY, teesOwed: owed, missingCards: [{ label: "Round 1", course: "zz Links" }] })).toContain("course card");
    expect(launchRefusal({ ...READY, teesOwed: owed, confirmed: 0 })).toContain("Nobody is entered yet");
  });
});

describe("the words when nobody is confirmed", () => {
  it("do not send a secretary with entries waiting to add players: the way out also names approving them", () => {
    const r = launchRefusal({ ...SET_UP, playingRounds: 2, confirmed: 0, dated: true, missingCards: [], unscorable: [] });
    expect(r).toMatch(/approve the entries waiting/i);
  });
});
