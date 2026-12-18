import { describe, it, expect } from "vitest";
import { expiryNotice, expiryShort, hoursLeft, isExpired, QUICK_ROUND_TTL_HOURS } from "@/lib/domain/round-expiry";
import { readSource } from "./source";

/**
 * The people whose scores are about to go, and what they are told.
 *
 * A casual round deletes itself about a day after it is set up, and the whole
 * justification for that being acceptable is that the people it belongs to are
 * told BEFORE it happens. Two things were wrong with that:
 *
 * The warning rendered only on /dashboard, and `landingScreenFor` sends every
 * player to /me. So in an Ada-versus-Bo round the person who set it up was
 * warned and their opponent was not, and the other three of a fourball lost
 * the card with no notice at all.
 *
 * And the sentence names a button. `keepRound` is staff-only and refuses
 * everybody else by name, so "Keep it to hold on to the scores" was an
 * instruction a player could not follow, about scores they were about to lose.
 */
describe("what a casual round tells the people in it", () => {
  it("names the button for whoever can press it", () => {
    expect(expiryNotice(6, true)).toContain("Keep it to hold on to the scores");
  });

  it("names the remedy a player actually has", () => {
    const s = expiryNotice(6, false);
    expect(s).toContain("Ask whoever set it up");
    // Not the button. `keepRound` refuses them, so this would be an
    // instruction that fails when followed.
    expect(s).not.toContain("Keep it to hold on to");
  });

  it("still warns the player, which is the half that must never be hidden", () => {
    // The button is the part they cannot use; the sentence is the part they
    // need. An empty string here is scheduled data loss nobody consented to.
    expect(expiryNotice(6, false)).toContain("deleted");
    expect(expiryNotice(0, false)).toContain("deleted");
  });

  it("says nothing at all about a tournament, to either of them", () => {
    // `hoursLeft` is null for every tournament that has ever existed, and an
    // empty notice is what stops the banner mounting.
    expect(expiryNotice(null, true)).toBe("");
    expect(expiryNotice(null, false)).toBe("");
  });

  it("keeps the no-countdown rule for both readers", () => {
    /**
     * The sweep runs once a day, so a round that expires at 07:00 is not
     * actually removed until the next pass. "Deleted in about 7 hours" would
     * be a promise the app cannot keep, and the person who believes the
     * precise version is the person who waits.
     */
    for (const canKeep of [true, false]) {
      expect(expiryNotice(7, canKeep)).not.toMatch(/\b7\b/);
      expect(expiryNotice(7, canKeep)).toContain("about a day");
    }
  });

  it("changes its first half, not its second, once the day has gone", () => {
    expect(expiryNotice(0, false)).toContain("passed its day");
    expect(expiryNotice(0, false)).toContain("Ask whoever set it up");
  });
});

/**
 * And the banner has to be ON the screen a player lands on.
 *
 * A pure test of the wording cannot see that — it passed for the whole time
 * the warning was rendering on a screen no player ever reaches.
 */
describe("where the warning renders", () => {
  it("is on the player's own screen, worded for whoever is reading it", () => {
    /**
     * Worded for a PLAYER when a player reads it — and for the person who set
     * the round up when they do, because they land here too, playing in it.
     * It was hard-coded false, which told the organizer to "ask whoever set it
     * up" (walked 2026-09-27). The flag is `keepRound`'s own guard, staff.
     */
    const me = readSource("src/app/(player)/me/page.tsx");
    expect(me).toMatch(/<RoundExpiryBanner/);
    // Worded for the reader AND for whether the round can be kept at all.
    expect(me).toMatch(/expiryNotice\(hoursLeft\(state\.event\), isStaff, keepRefusal\)/);
    expect(me).toMatch(/canKeep=\{isStaff\}/);
    expect(me).toMatch(/keepRefusal=\{keepRefusal\}/);
    expect(me).toMatch(/await casualKeepRefusalFor\(state\.event\.id\)/);
    expect(me).toMatch(/const isStaff = session\.role === "admin" \|\| session\.role === "assistant"/);
    const action = readSource("src/app/actions/round-expiry.ts");
    expect(action).toMatch(/session\.role !== "admin" && session\.role !== "assistant"/);
  });

  it("is still on the console, worded for whoever can keep it", () => {
    // On the casual round's one screen since 2026-10-06 — the dashboard now
    // sends a casual round there. The full sentence sits behind the short
    // line's ⓘ, worded by the same readers for the same person.
    const screen = readSource("src/components/CasualRoundScreen.tsx");
    expect(screen).toMatch(/notice=\{expiryNotice\(hours, isStaff, keepRefusal\)\}/);
    expect(screen).toMatch(/short=\{expiryShort\(hours, isStaff\)\}/);
    expect(screen).toMatch(/keepRefusal=\{keepRefusal\}/);
    expect(screen).toMatch(/await casualKeepRefusalFor\(event\.id\)/);
  });

  it("says it in one line without changing who is told what", () => {
    // Whoever can keep it has the button beside the line; the line is short.
    // And it says what HAPPENS — "Kept for a day only" was not understood
    // (2026-10-06).
    expect(expiryShort(10, true)).toBe("Deleted after a day.");
    // Whoever cannot has no button, so the line names their remedy itself —
    // and never tells them to press something they do not have.
    expect(expiryShort(10, false)).toBe("Deleted after a day — ask whoever set it up to keep it.");
    expect(expiryShort(0, true)).toBe("Being deleted soon.");
    expect(expiryShort(0, false)).toContain("ask whoever set it up");
    expect(expiryShort(null)).toBe("");
  });
});

/**
 * AND NOBODY IS TOLD TO KEEP A ROUND THAT CANNOT BE KEPT (2026-09-29).
 *
 * On the Par terms a casual round keeps its 24 hours. Both remedies above —
 * "Keep it" and "Ask whoever set it up to keep it" — are then instructions
 * `keepRound` refuses when followed, so the one remedy that exists is named.
 */
describe("a round the plan will not let anybody keep", () => {
  const refusal = "On the free Par plan a casual round is kept for 24 hours. Upgrade to Birdie to keep it for good.";

  it("names the upgrade to whoever set it up, and never the button", () => {
    const s = expiryNotice(6, true, refusal);
    expect(s).toContain("Upgrade to Birdie");
    expect(s).not.toContain("Keep it to hold on to");
    expect(s).toContain("deleted");
    expect(expiryNotice(0, true, refusal)).toContain("passed its day");
  });

  it("tells a partner who joined by its code to ask, and sells them no plan (2026-10-04)", () => {
    /**
     * This said "Upgrade to Birdie" to the player as well, and was right that
     * "Ask whoever set it up TO KEEP IT" was an instruction `keepRound` refuses
     * on Par. The line now promises no button: it names the person, who is the
     * one shown the upgrade. A partner on their own scorecard was being sold a
     * club plan for a round they did not make.
     */
    for (const hours of [6, 0]) {
      const s = expiryNotice(hours, false, refusal);
      expect(s).not.toContain("Upgrade");
      expect(s).not.toContain("Birdie");
      expect(s).not.toContain("to keep it");
      expect(s).toContain("Ask whoever set it up if you want the scores kept.");
      // Still warned — the half that must never be hidden.
      expect(s).toMatch(/deleted/);
    }
  });

  it("CONTROL: with no refusal the wording is exactly as before", () => {
    expect(expiryNotice(6, true, null)).toBe(expiryNotice(6, true));
    expect(expiryNotice(6, false, null)).toBe(expiryNotice(6, false));
  });

  it("the play shell passes the same refusal", () => {
    const page = readSource("src", "app", "play", "page.tsx");
    expect(page).toMatch(/expiryNotice\(hoursLeft\(event\), false, keepRefusal\)/);
    expect(page).toMatch(/await casualKeepRefusalFor\(event\.id\)/);
  });

  it("the refusal the screen shows is the one the action gives", () => {
    // One rule, three readers: the sentence, the button, and the refusal.
    const action = readSource("src/app/actions/round-expiry.ts");
    expect(action).toMatch(/casualKeepRefusal\(event\.organization\.subscription\)/);
  });
});

/** The rules underneath it, unchanged — the control on everything above. */
describe("the expiry rule itself", () => {
  it("is a stored column and never inferred", () => {
    expect(isExpired({ expiresAt: null })).toBe(false);
    expect(isExpired({})).toBe(false);
    expect(hoursLeft({ expiresAt: null })).toBeNull();
  });

  it("never promises time that has already gone", () => {
    const now = new Date("2026-06-01T12:00:00Z");
    // Fifty minutes left rounds DOWN to nought, not up to one hour.
    expect(hoursLeft({ expiresAt: new Date("2026-06-01T12:50:00Z") }, now)).toBe(0);
    expect(hoursLeft({ expiresAt: new Date("2026-06-01T11:00:00Z") }, now)).toBe(0);
    expect(hoursLeft({ expiresAt: new Date("2026-06-02T12:00:00Z") }, now)).toBe(QUICK_ROUND_TTL_HOURS);
  });
});

/**
 * AND THE PLAY SHELL, which became the important one last.
 *
 * A casual round deletes itself about a day after it is set up, and the whole
 * justification is that the people it belongs to are told first. The warning
 * reached /dashboard, then /me — and `/play` was still silent.
 *
 * That was defensible while a guest could not reach a card at all. It stopped
 * being defensible the moment a quick round started issuing a Round Code: a
 * fourball's other three players now score here, with no account, and they
 * were scoring a round that vanished overnight with nothing said.
 */
describe("the play shell tells a code-redeemed player too", () => {
  const play = () => readSource("src/components/PlayClient.tsx");

  it("renders the warning in the shell, not in each surface", () => {
    /**
     * In `Shell`, so a surface added later carries it without anybody
     * remembering — and there are four of them already (the picker, the match,
     * the no-match note and the card). Adding it four times is how three of
     * them end up right and one does not.
     */
    // The shell and each step of /play are files of their own since the code page stopped carrying the card (S5, 11 Dec).
    expect(readSource("src/components/PlayShell.tsx")).toMatch(/function Shell\([\s\S]*\{notice && \(/);
    const src = [play(), readSource("src/components/PlayCardStep.tsx"), readSource("src/components/PlayMatchStep.tsx")].join("\n");
    // And every surface passes it — and its one-line form (2026-10-07), the
    // words the host reads on the round's own screen.
    // Read per opening tag, so a prop added beside these (the board link,
    // 2026-10-18) does not read as one taken away.
    const shells = src.match(/<Shell\b[^>]*>/g) ?? [];
    expect(shells.length).toBeGreaterThanOrEqual(10);
    for (const tag of shells) {
      expect(tag).toContain("notice={props.expiryNotice}");
      expect(tag).toContain("short={props.expiryShort}");
      // And the way to the public board, on every surface a code holder sees.
      expect(tag).toContain("boardHref={props.boardHref}");
    }
  });

  it("is worded for somebody who cannot keep the round", () => {
    // `keepRound` is staff-only and the people on this surface are exactly the
    // ones who are not staff.
    const page = readSource("src", "app", "play", "page.tsx");
    expect(page).toMatch(/expiryNotice\(hoursLeft\(event\), false, keepRefusal\)/);
    /**
     * EVERY surface, counted — not "it appears somewhere".
     *
     * There are three `PlayClient` renders with an event behind them: the
     * card, the no-match note and the match itself. Asserting the prop is
     * merely present left unwiring one of the three green, which mutation
     * caught: two right and one silently not is exactly the shape this file
     * keeps finding.
     */
    //
    // Counted against the renders themselves rather than a number (2026-10-07:
    // a fourth — the side-round note — took it from 3): every `PlayClient`
    // except the three `stage="code"` returns (the third, 14 Dec 2026, is a player no longer in the round) has a round
    // behind it.
    const renders = page.split("<PlayClient").length - 1;
    const beforeAnyRound = page.split('<PlayClient stage="code" />').length - 1;
    expect(beforeAnyRound).toBe(3);
    expect(renders, "the count of surfaces is a real one").toBeGreaterThanOrEqual(4);
    expect(page.split("expiryNotice={expiry}").length - 1).toBe(renders - beforeAnyRound);
  });

  it("says nothing on the screen that has no round yet", () => {
    // The two `stage="code"` returns come before the event is even loaded —
    // there is nothing to be temporary until a code has been redeemed.
    const page = readSource("src", "app", "play", "page.tsx");
    expect(page).toMatch(/if \(!session\) return <PlayClient stage="code" \/>;/);
    expect(page).toMatch(/if \(!event\) return <PlayClient stage="code" \/>;/);
  });
});

/**
 * And the code screen speaks to both kinds of round.
 *
 * It cannot know which it is: the code has not been entered, so there is no
 * event to ask about its shape. The wording therefore has to be true of a club
 * medal and a Sunday fourball at once.
 */
describe("what the code screen says it is asking for", () => {
  it("does not send a casual golfer looking for a tee sheet", () => {
    /**
     * It read "the round code your organizer gave you — it's on the tee
     * sheet". A quick round has neither, and since one started issuing codes
     * this is the screen its players arrive on.
     */
    // Anchored on the box's hint (one code box, 2026-11-17: "Round code or player link code").
    const src = readSource("src/components/PlayClient.tsx");
    const screen = src.slice(src.indexOf("CODE_WORDS.boxHint"), src.indexOf("CODE_WORDS.boxHint") + 240);
    expect(src.indexOf("CODE_WORDS.boxHint"), "the code screen's hint moved").toBeGreaterThan(0);
    expect(screen).not.toMatch(/your organizer gave you/);
    expect(screen).toMatch(/whoever set the round up/i);
  });

  it("still tells a tournament player where to look", () => {
    // The tee sheet is kept as an example rather than dropped — a club medal's
    // players really do read it off one.
    const src = readSource("src/components/PlayClient.tsx");
    const screen = src.slice(src.indexOf("CODE_WORDS.boxHint"), src.indexOf("CODE_WORDS.boxHint") + 240);
    expect(screen).toMatch(/tee sheet/);
  });
});

/**
 * And the SHOTS have to reach that card from the server.
 *
 * A render test hands them in, so it cannot see the page failing to send them
 * — the wiring failure that has caught this suite three times today. The
 * defect it would hide is the one `stroke.ts` names: points computed from a
 * raw index while the dots beside them come from the resolved figure, "three
 * to five strokes apart on the same screen".
 */
describe("what the play page sends the card", () => {
  const page = () => readSource("src", "app", "play", "page.tsx");

  it("resolves the playing handicap through the one resolver", () => {
    // `strokeHandicapFor` puts a committee override and the frozen value ahead
    // of the roster figure, and applies the round's allowance. Rebuilding it
    // from `player.handicap` is the documented fault.
    expect(page()).toMatch(/strokeHandicapFor\(session\.playerId, cardStage\.id\)/);
    expect(page()).toMatch(/holeStrokesReceived\(playing, roundCard\.strokeIndex\[h\] \?\? 18, holeCount\)/);
  });

  it("tells the card how the round is scored, and what it is", () => {
    const src = page();
    expect(src).toMatch(/scoringBasis=\{cardStage\.scoringBasis\}/);
    // The format too: Modified Stableford is won on points whatever the basis
    // says, and only the format knows that.
    expect(src).toMatch(/roundFormat=\{cardStage\.format\}/);
    expect(src).toMatch(/shots=\{shots\}/);
  });

  it("selects the format it passes, rather than sending undefined", () => {
    // The select is the easy half to forget: the prop would still be there and
    // every Modified Stableford round would quietly score on the standard
    // table.
    const src = page();
    const select = src.slice(src.indexOf("const cardStage"), src.indexOf("const cardStage") + 400);
    expect(select).toMatch(/format: true/);
    expect(select).toMatch(/scoringBasis: true/);
  });
});

/**
 * And the page has to tell the card which kind of round it is.
 *
 * The render tests hand `staffApproves` in, so they cannot see the page
 * failing to send it — in which case it is undefined, falsy, and every
 * charity day quietly stops mentioning the committee that really is going to
 * review the card. The wrong direction of the same bug.
 */
describe("who the play page says accepts a card", () => {
  it("reads the round's own approval setting", () => {
    const page = readSource("src", "app", "play", "page.tsx");
    expect(page).toMatch(/staffApproves=\{!allowsAutoConfirm\(settings\)\}/);
  });
});
