import { describe, it, expect } from "vitest";
import { navForRole, screenName, TOURNAMENT_ONLY_SCREENS } from "../nav";
import { readSource } from "./source";
import { readHandicapIndex } from "../domain/handicap-label";

/**
 * A casual round's console, kept simple.
 *
 * Walked on 2026-09-10: set a quick round up as two people playing on Sunday,
 * pressed "Start the round", and landed in the organizer console with ten
 * links — "Tournament details", "Entries", "Rounds & formats",
 * "Messages", "Reports & export" — under headings reading Set up, Manage and
 * Results. A filing cabinet for an event that does not exist, describing a
 * round that is deleted tomorrow.
 *
 * The first attempt at this renamed those screens. That was the wrong fix and
 * was called out as such: renaming leaves a fourball inside a registration
 * desk with approvals and a waitlist, and inside a rounds screen with cut
 * lines and tiebreakers, reading friendlier labels. The two worlds were still
 * mixed.
 *
 * So they are gone, and `CasualRoundPanel` is what a round actually needs —
 * holes, shots, and the handicaps — on its own screen. Removing a door without
 * replacing it is stranding, which is the failure this session spent the day
 * removing elsewhere, so the replacement is asserted here too.
 */
const sidebar = (isMatch: boolean) => navForRole("admin", undefined, { isMatch, isPlayerToo: true });
const keys = (isMatch: boolean) => sidebar(isMatch).flatMap((s) => s.items.map((i) => i.key));
const labels = (isMatch: boolean) => sidebar(isMatch).flatMap((s) => s.items.map((i) => i.label));

describe("what a casual round's sidebar offers", () => {
  it("offers no tournament setup screens at all", () => {
    const ks = keys(true);
    for (const gone of ["event", "registration", "stages", "grouping", "access", "messages"]) {
      expect(ks, gone).not.toContain(gone);
    }
    // And none of the club's, which was already true and must stay true.
    for (const gone of ["organization", "roster", "series", "prizes"]) {
      expect(ks, gone).not.toContain(gone);
    }
  });

  it("keeps the golf, the board and the bet", () => {
    const ks = keys(true);
    for (const kept of ["dashboard", "entry", "leaderboard", "group-games", "me", "rules"]) {
      expect(ks, kept).toContain(kept);
    }
  });

  it("is short enough to read at a glance", () => {
    /**
     * The number IS the feature. Ten links for two people playing each other
     * on a Sunday is what this is fixing, and a cap is the only assertion that
     * notices a screen quietly being added back.
     *
     * Deliberately a ceiling rather than an exact list — a casual round
     * gaining one genuinely useful screen should not be a test failure, and
     * gaining five should.
     */
    expect(keys(true).length).toBeLessThanOrEqual(7);
    // And a tournament keeps its full console, so this is not a cap on
    // everybody.
    expect(keys(false).length).toBeGreaterThan(12);
  });

  it("heads what is left with what is happening, not a lifecycle", () => {
    // "Set up → Manage → Results" describes running a competition, which is a
    // strange thing to show somebody who has just pressed "Start the round".
    const ss = sidebar(true).map((s) => s.label);
    expect(ss).toContain("Playing");
    for (const gone of ["Set up", "Manage", "Results", "Club"]) {
      expect(ss, gone).not.toContain(gone);
    }
  });

  it("leaves a tournament's sidebar exactly as it was", () => {
    // The control, and the one that matters most: a change for ONE shape that
    // leaked would rewrite the console for every club in the product.
    const ls = labels(false);
    for (const kept of ["Entries", "Rounds & formats", "Event details", "Messages"]) {
      expect(ls, kept).toContain(kept);
    }
    expect(sidebar(false).map((s) => s.label)).toContain("Set up");
  });
});

/**
 * REMOVING A DOOR WITHOUT REPLACING IT IS STRANDING.
 *
 * `roles.test.ts` used to assert `registration` and `stages` PRESENT on a
 * match, on a reason that was right about the need: the field screen is where
 * a wrong handicap gets fixed, and Rounds is where eighteen becomes nine. Both
 * are real things a fourball does. They just do not need a registration desk
 * to do them.
 */
describe("the screens the sidebar hides are closed to a typed URL too", () => {
  /**
   * Walked 2026-09-30: a casual round's host typed /event, /stages,
   * /registration, /access and /prizes and each opened — the sidebar was the
   * only reader of TOURNAMENT_ONLY_SCREENS. Both screen guards now ask the same
   * set, so the sidebar and the door cannot disagree.
   */
  const helpers = () => readSource("src/lib/page-helpers.ts");
  const body = (src: string, fn: string) => {
    const start = src.indexOf(`export async function ${fn}(`);
    expect(start, `${fn} not found`).toBeGreaterThan(-1);
    const next = src.indexOf("export ", start + 1);
    return src.slice(start, next === -1 ? undefined : next);
  };

  it("the refusal asks the sidebar's own set, and sends the host back to the round", () => {
    const src = helpers();
    const guard = src.slice(src.indexOf("async function refuseTournamentScreenOnCasualRound("));
    expect(guard).toMatch(/screenAppliesToMatch\(key\)/);
    expect(guard).toMatch(/isMatch\(/);
    // The round's one screen since 2026-10-06 — see `CasualRoundScreen`.
    expect(guard).toMatch(/redirect\("\/entry"\)/);
  });

  for (const fn of ["requireScreen", "requireOrgScreen"]) {
    it(`${fn} applies it`, () => {
      expect(body(helpers(), fn)).toMatch(/refuseTournamentScreenOnCasualRound\(/);
    });
  }
});

describe("what replaces them", () => {
  const panel = () => readSource("src/components/CasualRoundPanel.tsx");

  it("changes the holes, the shots and the handicaps", () => {
    const src = panel();
    // `, force` since 2026-10-07: a switch that re-scores the cards already in
    // asks first and is then sent again forced — see `change` in the panel.
    expect(src).toMatch(/setStageHoles\(stageId, n(, force)?\)/);
    expect(src).toMatch(/setStageScoringBasis\(stageId, "gross"(, force)?\)/);
    expect(src).toMatch(/setStageScoringBasis\(stageId, "net"(, force)?\)/);
    // What it is handed is what the one reader of a typed index made of the box
    // (`readHandicapIndex`, 2026-10-13), not a number this screen worked out.
    // With what the box showed when the typing began, since D19-UNTOUCHED-BOX (22 Dec 2026).
    // Mapped through the hook's `saw` since #1895 (23 Dec 2026): after a lost answer it says every index the club may hold.
    expect(src).toMatch(/updateSignup\(p\.id, \{ handicap: read\.value, saw: saw\(\(shown\) => \(\{ handicap: indexSeen\(shown\) \}\)\) \}\)/);
  });

  it("reuses the tournament's own actions rather than writing a second set", () => {
    // They carry the authorization and the validation. A parallel set written
    // for casual rounds would be a second place for those rules to be wrong —
    // the defect class this codebase keeps paying for. What is separate is the
    // SCREEN, not the engine.
    expect(panel()).toMatch(/from "@\/app\/actions\/tournament"/);
  });

  it("refuses to leave a round with fewer than two players", () => {
    // Two is the smallest round there is; removing the second leaves no round.
    expect(panel()).toMatch(/players\.length > 2/);
  });

  it("shows a plus handicap as a plus, never as a minus", () => {
    // Stored negative. "-2" beside a name is the kind of wrong that looks
    // right and puts the shots in the wrong holes.
    // The reading is the shared reader's now, where "+2" is two better than
    // scratch (`a-typed-figure-is-read-one-way.test.ts` holds it to that); this
    // screen had its own copy, which is what this used to pin.
    expect(panel()).toMatch(/readHandicapIndex\(e\.target\.value\)/);
    expect(readHandicapIndex("+2")).toEqual({ kind: "index", value: -2 });
  });

  it("is on the round's own screen, for whoever set it up", () => {
    // Behind the one screen's More since 2026-10-06, staff only.
    const screen = readSource("src/components/CasualRoundScreen.tsx");
    expect(screen).toMatch(/isStaff && stage && \(\s*<CasualRoundPanel/);
  });

  it("is not on a tournament's dashboard", () => {
    // A club has its own screens for all of this, and two places to set one
    // number is how they come to disagree. The dashboard sends a casual round
    // away before it renders anything, and has no panel to show anybody else.
    const dash = readSource("src", "app", "(app)", "dashboard", "page.tsx");
    expect(dash).not.toContain("<CasualRoundPanel");
    expect(dash).toContain('await casualHome("/dashboard", (await clubOfEvent((await requireEventSession()).eventId))?.shape);');
    // The rule itself, said once for this page and the layout.
    expect(readSource("src/lib/page-helpers.ts")).toMatch(/if \(pathname === "\/dashboard" && isMatch\(shape\)\) redirect\(await keepingPreview\("\/entry"\)\);/);
  });

  it("sends a casual round away BEFORE the home and the needs-you-now list are built", () => {
    // The redirect is the ONLY thing keeping a casual cup from What's next, whose lineup line opens /foursomes, which refuses
    // a casual round. So it must stay, and stay ahead of everything that builds or renders those lines (B149-b/B161 tidy).
    const dash = readSource("src", "app", "(app)", "dashboard", "page.tsx");
    const redirectAt = dash.indexOf("await casualHome(");
    expect(redirectAt, "the casual redirect is gone").toBeGreaterThan(-1);
    // And before the tournament is loaded at all (14 Dec 2026): the hop read the database a hundred and fifty times to answer "go there".
    for (const later of ["await requireState()", "secretaryHomeFor(", "<NeedsYouNow", "needsYouNow(", "<WhatsNext"]) {
      const at = dash.indexOf(later);
      expect(at, `${later} is no longer on the dashboard (update this guard)`).toBeGreaterThan(-1);
      expect(redirectAt, `the casual redirect must come before ${later}`).toBeLessThan(at);
    }
  });

  it("and the console around it is not worked out first: the layout asks the same rule straight after the round's own row", () => {
    const layout = readSource("src", "app", "(app)", "layout.tsx");
    const asked = layout.indexOf('if (!session.openEventDeleted) await casualHome(asked.get("x-pathname"), event?.shape);');
    expect(asked, "the layout no longer asks").toBeGreaterThan(layout.indexOf("await prisma.event.findUnique("));
    for (const later of ["await loadEventState(", "await tournamentStatusFor(", "await myPlayerIds(", "await brandForEvent("]) {
      expect(layout.indexOf(later), `${later} is no longer in the layout (update this guard)`).toBeGreaterThan(-1);
      expect(asked, `worked out before the hop: ${later}`).toBeLessThan(layout.indexOf(later));
    }
  });
});

/**
 * ONE SCREEN, NO CONSOLE (Ajay, 2026-10-06: "casual round should be just one
 * screen including score entry for the foursome").
 */
describe("a casual round is one screen", () => {
  const layout = () => readSource("src", "app", "(app)", "layout.tsx");

  it("has no sidebar and no tab bar", () => {
    const src = layout();
    expect(src).toMatch(/const casualShell = isMatch\(event\?\.shape\)/);
    // The sidebar, or the desktop frame on a new-look room (RD-15): both under the one question, and drawn nowhere else.
    expect(src).toMatch(/\{!casualShell &&\s*\(frame \? \(\s*<ConsoleFrameLazy[\s\S]*?\) : \(\s*sidebar\s*\)\)\}/);
    expect(src.match(/<Sidebar\b/g)).toHaveLength(1);
    expect(src).toMatch(/const sidebar = \(\s*<Sidebar/);
    // The tab bar, or the new phone's foot (RD-16): both under the same question, and drawn nowhere else.
    expect(src).toMatch(/\{!casualShell &&\s*\(phone \? \(\s*<PhoneFootLazy[\s\S]*?\) : \(\s*<MobileTabBar[\s\S]*?\)\)\}/);
    expect(src.match(/<MobileTabBar\b/g)).toHaveLength(1);
    expect(src.match(/<PhoneFootLazy\b/g)).toHaveLength(1);
  });

  it("still leads back from the pages its More opens", () => {
    expect(layout()).toMatch(/\{casualShell && <BackToTheRound \/>\}/);
    expect(readSource("src/components/BackToTheRound.tsx")).toMatch(/href="\/entry"/);
  });

  it("puts the card, the standing, the money and More on the round screen", () => {
    const page = readSource("src", "app", "(app)", "entry", "page.tsx");
    // Both ways a casual round's card is drawn — strokes and matches, and sides.
    expect(page.split("<CasualRoundScreen").length - 1).toBe(2);
    const screen = readSource("src/components/CasualRoundScreen.tsx");
    for (const part of ["{children}", "standing.title", "cash.anyGame", "More: "]) {
      expect(screen, part).toContain(part);
    }
  });

  it("keeps the friends' code in More, named first, not on the screen", () => {
    /**
     * Ajay, 2026-10-06: "do we need to show the code?" — no. One phone keeps
     * the group's card, which is what the screen is for; the code is for the
     * occasional friend who wants their own card, once, on the first tee.
     */
    const screen = readSource("src/components/CasualRoundScreen.tsx");
    expect(screen).toMatch(/const moreParts = \[\s*code \? "Friends' code" : "",/);
    const details = screen.indexOf("<details");
    const firstCode = screen.indexOf("<code");
    expect(details, "More is gone").toBeGreaterThan(-1);
    expect(firstCode, "the code is not drawn at all").toBeGreaterThan(-1);
    expect(firstCode, "the code is on the screen, outside More").toBeGreaterThan(details);
  });

  it("keeps a tournament's console exactly as it was", () => {
    // The control: the same layout still draws both for every other shape.
    const src = layout();
    expect(src).toContain("<Sidebar");
    expect(src).toContain("<MobileTabBar");
    expect(src).toMatch(/className=\{casualShell \? "app-main app-main-casual" : "app-main"\}/);
  });
});

/**
 * A screen still has one name.
 *
 * `screenName`'s docstring states the rule: a cross-reference "has to call it
 * what the sidebar calls it, or the reader hunts for a screen that is not in
 * the list". Only one screen is renamed for a casual round now, and the reader
 * takes the shape so the two cannot split.
 */
describe("what a casual round calls the screens it keeps", () => {
  it("calls the export and the overview what they are for a round", () => {
    expect(screenName("/reports", true)).toBe("Export this round");
    expect(screenName("/reports")).toBe("Results");
    // "Dashboard" is a word for a desk, and this screen already titles itself
    // "The match" on a casual round — the sidebar was the half still calling
    // it something else.
    expect(screenName("/dashboard", true)).toBe("This round");
    expect(screenName("/dashboard")).toBe("Home");
  });

  it("renames nothing else", () => {
    // Score entry, the board, the rules and the money mean the same thing to a
    // fourball as to a championship. A map that grew past the two above would
    // be the console quietly becoming two consoles.
    for (const href of ["/entry", "/leaderboard", "/rules", "/group-games", "/me"]) {
      expect(screenName(href, true), href).toBe(screenName(href, false));
    }
  });

  it("is what the round screen's links ask, with the shape passed in", () => {
    // The dashboard's tiles asked this until it stopped showing casual rounds;
    // the one screen's More is where a casual round's other pages are named.
    const src = readSource("src/components/CasualRoundScreen.tsx");
    expect(src).toMatch(/screenName\("\/reports", true\)/);
    expect(src).toMatch(/screenName\("\/rules", true\)/);
  });

  it("keeps one set of screens for both readers", () => {
    // The sidebar and the per-tournament setup checklist ask the same set, so
    // a decision about a casual round is made in one line.
    for (const key of ["event", "registration", "stages", "messages"]) {
      expect(TOURNAMENT_ONLY_SCREENS.has(key), key).toBe(true);
    }
  });
});

/**
 * And the card screen, which is where a casual golfer actually spends the
 * round.
 *
 * Walked on 2026-09-10 after the sidebar was cut: the screen itself still
 * carried "Import scores" — bring in a whole round from a spreadsheet —
 * "Clear scores", whose own tooltip says it removes scores "without touching
 * the draw", and a toggle between entering "Match by match" and across the
 * "Whole field". Two people standing on the same tee have no spreadsheet, no
 * draw and no field.
 */
describe("the card screen on a casual round", () => {
  const entry = () => readSource("src/components/EntryModes.tsx");

  it("offers no spreadsheet import and no bulk clear", () => {
    const src = entry();
    // The casual gate, followed by anything else the control is gated on —
    // since 2026-09-26 both also say `!bracket` (a knockout round is recorded
    // on the Bracket; the clear asks `listOffersClearScores`, as `clears`). The guarantee is that `!casual` is in the gate.
    // The ROLE in front of it is the action's business, not this test's: the
    // bulk clear became organizer-only on 2026-09-26 (`clearRoundScores` is),
    // so its gate reads `isAdmin`. Either role, `!casual` must follow.
    expect(src).toMatch(/isStaff && !casual(?: && !\w+)* && \(/);
    expect(src).toMatch(/is(?:Staff|Admin) && !casual && !clearing(?: && !?\w+)* && \(/);
  });

  it("does not ask how to type the scores in", () => {
    // `defaultMode` reads the round's own format, so for a casual round the
    // toggle only ever offers the wrong one of the two — under a label
    // describing a field they do not have.
    expect(entry()).toMatch(/\{!casual(?: && !\w+)* && \(/);
  });

  it("does not offer a committee step to a round that has no committee", () => {
    /**
     * A CONTRADICTION, not clutter.
     *
     * `createMatch` sets a quick round to player confirmation and says why in
     * its own words: "there is no committee to approve a card that both
     * players just agreed on standing on the 18th green". #281 made the
     * player's own screens say exactly that — a signed card reads "Certified
     * — that's your card", toned done, and `/play` tells them nobody else has
     * to accept it.
     *
     * `RoundApproval` was still telling the same person, one screen away,
     * that "only accepted cards are results". Both were shown to whoever set
     * the round up, because they are staff of their own personal organization
     * and `isStaff` is therefore true for a fourball of two.
     */
    expect(entry()).toMatch(/mode === "stroke" && isStaff && !casual(?: && !\w+)* && \(/);
  });

  it("still gives a tournament its committee step", () => {
    // The control, and the more important half: a club medal's cards are not
    // results until somebody accepts them, and that panel is where.
    expect(entry()).toMatch(/<RoundApproval/);
  });

  it("keeps all three for a tournament, which is what they are for", () => {
    // The control. A club typing up Saturday's cards on Monday is exactly who
    // the import exists for.
    const src = entry();
    expect(src).toMatch(/Import scores/);
    expect(src).toMatch(/Clear scores/);
    expect(src).toMatch(/Match by match/);
    expect(src).toMatch(/Whole field/);
  });

  it("leaves the heading to the round's own screen", () => {
    /**
     * It said `{casual ? "Playing" : "Manage"}` over "Score entry". Since
     * 2026-10-06 a casual round has no sidebar for a kicker to follow, and its
     * one screen heads itself — so the whole header is the tournament's.
     */
    const src = entry();
    expect(src, "the casual kicker is back").not.toContain('"Playing"');
    // The whole header (S5b: the head and the tools row) is behind `!casual`.
    expect(src).toMatch(/\{!casual && \(\s*<div className="entry-head"/);
    expect(src).toMatch(/const toolsRow = !casual && \(\s*<div className="entry-after-card"/);
    const screen = readSource("src/components/CasualRoundScreen.tsx");
    expect(screen).toMatch(/<h1 className="page-title"[^>]*>The round<\/h1>/);
  });

  it("S5b: the venue block drops under the card only with a card AND tees resolved, and the DOM order is chosen once", () => {
    const src = entry();
    // No course, no par/stroke index, or no tees: the warning stays above the card, as today.
    expect(src).toContain("const venueAfterCard = !!round.venueSettled;");
    // The page decides it: a usable stroke index (not all zeros) and tees CHOSEN (an inherited name is not a choice).
    const page = readSource("src/app/(app)/entry/page.tsx");
    const settled = page.slice(page.indexOf("venueSettled: (() =>"), page.indexOf("// The card this round is scored against"));
    expect(settled).toContain("!hasUsableIndex(v.strokeIndex)");
    expect(settled).toContain("sets.length === 1 || sets.some((t) => t.id === stage.teeId || t.id === chosenEventTee(state.event))");
    expect(settled, "an inherited tee name is not a choice").not.toContain("inheritedTeeName");
    // Chosen ONCE: a listener that followed every rotation would remount the tools and lose a pasted import.
    expect(src).not.toMatch(/addEventListener\(\s*"change"/);
    expect(src).toMatch(/if \(window\.matchMedia\?\.\(CARD_FIRST\)\.matches\) setCardFirst\(true\);/);
  });

  it("still calls the screen what the sidebar calls it", () => {
    /**
     * The heading was briefly renamed to "The card" and put back. A screen has
     * one name — `screenName` states the rule — and a heading disagreeing with
     * the sidebar is that rule broken on the page that has it open.
     */
    expect(entry()).toMatch(/<h1[^>]*>Score entry<\/h1>/);
    expect(screenName("/entry", true)).toBe("Score entry");
  });

  it("is told which shape it is by the page, not left to guess", () => {
    const page = readSource("src", "app", "(app)", "entry", "page.tsx");
    // Read ONCE into `casualRound` and passed down. Three things on that page
    // turn on it now — this prop, the venue library's scope, and nothing else
    // should have to ask a second time.
    expect(page).toMatch(/const casualRound = isMatch\(state\.event\.shape\)/);
    expect(page).toMatch(/casual=\{casualRound\}/);
  });

  it("offers the club's courses even though the round is not the club's", () => {
    /**
     * The regression this fixes, and it was one I introduced: once a quick
     * round moved into the person's own organization, the venue picker on this
     * screen asked THAT organization for its courses and got none. A secretary
     * setting up a fourball at their own course could no longer find it.
     *
     * `/match/new` has always read the person's clubs for the same picker, so
     * the two screens ask one question. A golf course is a physical place, not
     * club apparatus — offering it is a convenience, not the club taking the
     * round over.
     *
     * That one question is the PLAYER's clubs since 2026-09-18. It used to be
     * the staff scope, which meant "a secretary setting up a fourball at their
     * own course" was literally the only person it worked for.
     */
    const page = readSource("src", "app", "(app)", "entry", "page.tsx");
    expect(page).toMatch(
      /casualRound \? await organizationIdsForPlayer\(session\.email\) : state\.event\.organizationId/,
    );
  });
});

/**
 * THE SAME SCOPE MISTAKE, THREE TIMES.
 *
 * Once a quick round stopped belonging to a club, every read scoped to the
 * EVENT's organization started asking a personal organization for a club's
 * data and getting nothing. It was found three times by reading:
 *
 *   - the venue picker on the card screen, which lost the club's courses;
 *   - `createMatch`'s member re-read, which turned every club member into a
 *     guest and cut their handicap loose from the club's own record;
 *   - the course-setup prompt, whose entire job is to offer a course and which
 *     offered an empty library.
 *
 * Three is enough to stop finding them one at a time. This pins the rule at
 * the only screen a casual round can reach that reads a club list at all —
 * `/event` is tournament-only, and the sidebar test above is what keeps it so.
 */
describe("reading a club's lists from a casual round", () => {
  it("scopes every club-course read to the person, not to the round's organization", () => {
    const page = readSource("src", "app", "(app)", "entry", "page.tsx");
    const calls = page.split("clubCourses(").slice(1);
    // Both of them: the setup prompt and the venue picker.
    expect(calls.length).toBe(2);
    for (const [i, call] of calls.entries()) {
      const args = call.slice(0, 160);
      expect(args, `clubCourses call ${i + 1}`).toMatch(
        /casualRound \? await organizationIdsForPlayer\(session\.email\) : state\.event\.organizationId/,
      );
    }
  });

  it("re-reads a claimed member id against the person's clubs", () => {
    // Wider than the round's organization, and still a re-read: an id from a
    // form is never believed. See casual-round-member-link.audit.test.ts.
    const setup = readSource("src/app/actions/match-setup.ts");
    expect(setup).toMatch(/organizationId: \{ in: await organizationIdsForPlayer\(session\.email\) \}/);
    expect(setup).toMatch(/realMembers\.has\(p\.memberId\) \? p\.memberId : null/);
  });

  it("asks the SAME question everywhere, and it is the player's clubs", () => {
    /**
     * THE INVARIANT ALL OF THE ABOVE IS REALLY PROTECTING, pinned once.
     *
     * `searchCourseDirectory` says it out loud — "it has to ask the question
     * that list asked … `organizationIdsFor` is that scope named once so the
     * other readers ask the same question" — and the cost of them drifting is
     * on the record: a course marked as already held, and held by nobody.
     *
     * The scope was `organizationIdsFor`, which reads `OrganizationMember`,
     * and that table holds club OFFICERS only: approving a join request and
     * adding staff are the sole writers anywhere in `src`. So every one of
     * these reads was answered for the committee and for nobody else — on the
     * casual round, which exists for the person who has no committee. The
     * roster picker was built, shipped, and invisible to its users.
     *
     * A player scope is strictly wider than a staff one, so nothing an
     * organizer could reach has narrowed.
     */
    const sources = [
      ["entry/page.tsx", readSource("src", "app", "(app)", "entry", "page.tsx")],
      ["match-setup.ts", readSource("src/app/actions/match-setup.ts")],
      ["courses.ts", readSource("src/app/actions/courses.ts")],
      ["match/new/page.tsx", readSource("src", "app", "match", "new", "page.tsx")],
    ] as const;

    for (const [name, body] of sources) {
      expect(body, `${name} no longer asks the player scope`).toContain("organizationIdsForPlayer(");
      expect(
        /organizationIdsFor\(/.test(body.split("organizationIdsForPlayer(").join("")),
        `${name} still reads the STAFF scope for a casual round — the picker and the re-read must agree, or a member picked off the list is recorded as a guest`,
      ).toBe(false);
    }
  });

  it("still creates the round in the person's own organization", () => {
    // The line all of this sits on: the club's lists may be READ, and the club
    // gets no ownership of the round.
    const setup = readSource("src/app/actions/match-setup.ts");
    expect(setup).toMatch(/personalOrganizationFor\(session\.email, session\.name\)/);
  });
});

/**
 * A CASUAL ROUND IS NOT NECESSARILY A MATCH.
 *
 * `shape: "match"` is how a casual round is STORED, and the name was accurate
 * when the quick round was only ever one person against another. It then grew
 * four more formats — stroke play, modified Stableford, four-ball, foursomes —
 * and the dashboard's words never followed, because they all keyed off the
 * shape.
 *
 * Walked on 2026-09-18 by setting one up as a player. A Stroke Play round,
 * stored `format: "stroke"` with a "Stroke Play Round" stage, came out headed
 * **The match**, reporting **head to head**, and ranked under **Holes won** —
 * over a table that was printing gross, net and to-par directly underneath,
 * because `LeaderboardTable` is fed `isStroke` and asks the ROUND. The heading
 * contradicted its own columns.
 *
 * `event-answer-vs-round-answer` again, and this time in the words rather than
 * the arithmetic — which is why no scoring test could see it.
 */
describe("what the round screen calls a casual round", () => {
  /**
   * Since 2026-10-06 these words are the one screen's, read through
   * `casual-round.ts` — the dashboard no longer shows a casual round at all.
   * The rule is the one it learned on 2026-09-18: a phrase true only of a
   * MATCH is chosen by the round's basis, never by the event's shape.
   */
  const summary = readSource("src", "lib", "services", "casual-round.ts");
  const screen = readSource("src/components/CasualRoundScreen.tsx");

  /** Phrases that are true only of a round decided hole by hole. */
  const MATCH_ONLY = ["Where the match stands", "Holes won"];

  it("reads the round's basis, not the event's shape", () => {
    expect(summary).toContain("return !state.boardIsStroke;");
    expect(summary).toContain("const isMatchRound = casualIsMatch(state);");
  });

  it("guards every match-only phrase with it", () => {
    const unguarded: string[] = [];
    for (const phrase of MATCH_ONLY) {
      let at = summary.indexOf(phrase);
      expect(at, `"${phrase}" is not in the summary at all — did the copy change?`).toBeGreaterThan(-1);
      while (at !== -1) {
        // The ternary that chooses it sits immediately before the string.
        const before = summary.slice(Math.max(0, at - 80), at);
        if (!before.includes("isMatchRound")) unguarded.push(`${phrase} @${at}`);
        at = summary.indexOf(phrase, at + 1);
      }
    }
    expect(
      unguarded,
      "a casual round that is a medal would be told it is a match: " + unguarded.join(", "),
    ).toEqual([]);
  });

  it("heads every format with a word true of all of them", () => {
    // "The round" — a match is played over a round; a medal is not a match.
    expect(screen).toMatch(/<h1 className="page-title"[^>]*>The round<\/h1>/);
    for (const phrase of ["The match", "head to head", ...MATCH_ONLY]) {
      expect(screen, `the screen prints "${phrase}" itself, unguarded`).not.toContain(`"${phrase}"`);
      expect(screen, `the screen prints "${phrase}" itself, unguarded`).not.toContain(`>${phrase}<`);
    }
  });

  it("can see the shape it is looking for", () => {
    /**
     * The control. If `readSource` returned nothing, or the phrases were
     * reworded, the cell above would pass by finding nothing to check.
     */
    expect(summary.length).toBeGreaterThan(2000);
    expect(MATCH_ONLY.every((p) => summary.includes(p))).toBe(true);
    // And the alternative branch exists, so the guard is a real choice.
    expect(summary).toContain("Where the round stands");
    expect(summary).toContain("Gross, net and to-par");
  });
});
