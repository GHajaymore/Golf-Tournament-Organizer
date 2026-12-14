import { describe, it, expect } from "vitest";
import { TOURNAMENT_TEMPLATES, templateFor, suggestedFor, DEFAULT_TEMPLATE_KEY } from "../tournament-templates";
import { cleanSettings, DEFAULT_SETTINGS } from "../tournament-settings";
import { PLAYABLE_FORMAT_NAMES } from "../formats";
import { needsCourseData } from "../courses";
import { readSource } from "./source";
import { roundShapeMismatch } from "../domain/round-shape";
import { individualTieBreak } from "../domain/week-basis";

describe("template catalogue", () => {
  it("has unique keys", () => {
    const keys = TOURNAMENT_TEMPLATES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("every template's settings survive validation unchanged", () => {
    // A template that produced a value cleanSettings rejects would silently
    // become something other than what it says it is.
    for (const t of TOURNAMENT_TEMPLATES) {
      expect(cleanSettings(t.settings), `${t.key} settings are not all valid`).toEqual(t.settings);
    }
  });

  it("only uses formats an organizer can actually run", () => {
    // Playable, not merely scored: a template is a one-click setup, so it must
    // never drop someone into a round that can be configured but not scored.
    // This is the stricter of the two lists on purpose.
    for (const t of TOURNAMENT_TEMPLATES) {
      for (const r of t.rounds) {
        expect(PLAYABLE_FORMAT_NAMES, `${t.key} uses a format that can't be run yet`).toContain(
          r.format,
        );
      }
    }
  });

  it("uses a sane number of holes", () => {
    for (const t of TOURNAMENT_TEMPLATES) {
      for (const r of t.rounds) {
        expect([9, 18], `${t.key} has an odd hole count`).toContain(r.holes);
      }
    }
  });

  it("every template that applies anything starts at least one round", () => {
    /**
     * A tournament with no rounds has nowhere to enter a score, and the
     * creation path builds exactly what the template lists.
     *
     * EXCEPT THE BLANK ONE, which applies nothing by definition:
     * `createTournament` reads `templated?.rounds ?? []` and `templated` is
     * null for a blank template, so its rounds were never used. "Set it up
     * yourself" carried a Round Robin in that dead array — a scoring decision
     * sitting inside the one entry whose whole promise is that no decisions
     * are made for you. It is empty now, and this asserts the rule the
     * creation path actually follows rather than one it does not.
     */
    for (const t of TOURNAMENT_TEMPLATES) {
      if (t.blank) {
        expect(t.rounds, `${t.key} is blank and must apply nothing`).toEqual([]);
        continue;
      }
      expect(t.rounds.length, `${t.key} starts no rounds`).toBeGreaterThan(0);
    }
  });

  it("lays out a member-guest as five nine-hole matches", () => {
    // The shape of the event, not a detail of it: six pairs to a flight, each
    // playing the other five once. Building it by hand meant five trips
    // through the round builder, which is the assembly work that keeps clubs
    // on whatever they already use.
    const mg = TOURNAMENT_TEMPLATES.find((t) => t.key === "member-guest-rr")!;
    expect(mg.rounds).toHaveLength(5);
    expect(mg.rounds.every((r) => r.holes === 9)).toBe(true);
    expect(mg.rounds.every((r) => r.type === "Round Robin")).toBe(true);
    expect(mg.rounds[0].description).toContain("Match 1");
  });

  it("no starting point puts the whole field on one set of tees", () => {
    // Under "one" a woman is given the men's set's strokes whatever she plays (Rule 6.1). The organizer may choose it
    // for one event; no start chooses it for them. `new-events-price-each-player-off-their-tees.test.ts` has the figures.
    for (const t of TOURNAMENT_TEMPLATES) if (!t.blank) expect(t.settings.teePolicy, t.key).toBe("own");
  });

  it("never leaves players with no way to sign in", () => {
    for (const t of TOURNAMENT_TEMPLATES) {
      if (t.settings.scoreEntryBy !== "players") continue;
      expect(["email", "code", "both"], `${t.key} locks players out`).toContain(t.settings.playerAccess);
    }
  });

  it("never draws opponents for a round scored off a card, or the reverse", () => {
    /**
     * SWEPT, not spot-checked, because this is a whole class of mistake and
     * the two templates that had it are the two most-used stroke events in the
     * product.
     *
     * `stage-types.ts` has described the failure since the medal round was
     * added — "a round robin set to Stroke Play, which generated a full set of
     * pairings for a round in which nobody plays anybody" — and `createEvent`
     * quotes it back when explaining why "Start from scratch" no longer
     * defaults a round. The type was added; the templates that needed it were
     * never changed, and the club championship and the charity day both went
     * on drawing a schedule of matches for a medal.
     *
     * Measured through the ordinary flow on 2026-09-10: a charity day, eight
     * players, flights generated, TWELVE head-to-head matches in the database.
     */
    for (const t of TOURNAMENT_TEMPLATES) {
      for (const r of t.rounds) {
        const bad = roundShapeMismatch(r.type, r.format);
        expect(bad?.message ?? "", `${t.key}: ${r.type} + ${r.format}`).toBe("");
      }
    }
  });

  it("and the sweep can actually see one, or it is decoration", () => {
    // The mutation, written down: the pair the two templates held is refused,
    // and so is its mirror. A sweep whose rule returns null for everything
    // passes a catalogue of nonsense.
    expect(roundShapeMismatch("Round Robin", "Stroke Play")).not.toBeNull();
    expect(roundShapeMismatch("Stroke Play Round", "Match Play")).not.toBeNull();
  });
});

describe("individual templates", () => {
  const byKey = (k: string) => TOURNAMENT_TEMPLATES.find((t) => t.key === k)!;

  it("the medal is staff-scored and staff-approved together, and its board is not hidden from the field", () => {
    // The first two come as a set in practice. The board was blind until RD-05: a club posts its medal scores as cards
    // come in, and a committee that wants a blind event changes that one setting (the card says where).
    const t = byKey("club-championship");
    expect(t.settings.leaderboardVisibility).toBe("participants");
    expect(t.blurb).toMatch(/players see the standings as cards come in/);
    expect(t.blurb).toMatch(/For a blind event, change Who can see the leaderboard/);
    expect(t.settings.scoreEntryBy).toBe("staff");
    expect(t.settings.scoreApproval).toBe("staff");
  });

  it("league round lets players score live and confirm between themselves", () => {
    const t = byKey("league-round");
    expect(t.settings.scoreEntryBy).toBe("players");
    expect(t.settings.scoreEntryWindow).toBe("during");
    expect(t.settings.scoreApproval).toBe("players");
  });

  it("league and charity templates offer a Round Code", () => {
    // A society or charity roster is often names and nothing else, so email
    // sign-in alone would strand the field on the day.
    for (const key of ["league-round", "charity-day"]) {
      expect(["code", "both"]).toContain(byKey(key).settings.playerAccess);
    }
  });

  it("member-guest and charity day are publicly watchable", () => {
    expect(byKey("member-guest").settings.leaderboardVisibility).toBe("public");
    expect(byKey("charity-day").settings.leaderboardVisibility).toBe("public");
  });

  it("charity day plays the Stableford FORMAT, off handicap", () => {
    // Format gives the unit, basis gives the allocation (decided 2026-09-20).
    // This asserted the opposite — Stroke Play with a "stableford" basis — on
    // the premise that Stableford was not a playable format, which stopped
    // being true; so it froze the legacy spelling into every new tournament.
    const t = byKey("charity-day");
    expect(t.rounds[0].format).toBe("Stableford");
    expect(t.rounds[0].scoringBasis).toBe("net");
  });

  it("the round it starts is described as Stableford, not Stroke Play", () => {
    // Rounds & formats' tie-break sentence read the raw basis, so the new
    // Stableford round would have been told "scored as Stroke Play … lowest
    // net". Both spellings must read as Stableford; a medal must not.
    const r = byKey("charity-day").rounds[0];
    expect(individualTieBreak(r.scoringBasis, r.format)).toMatch(/Stableford points/);
    expect(individualTieBreak("stableford", "Stroke Play")).toMatch(/Stableford points/);
    expect(individualTieBreak("net", "Stroke Play")).toMatch(/lowest net/);
  });

  it("no template stores the legacy 'stableford' basis", () => {
    // The Rounds screen no longer offers it; a template must not create it.
    for (const t of TOURNAMENT_TEMPLATES) {
      for (const r of t.rounds) expect(r.scoringBasis, t.key).not.toBe("stableford");
    }
  });

  it("a template may pick a team format, now that sides can actually be drawn", () => {
    // This used to forbid team formats outright, because they were named in
    // formats.ts with no team model behind them — a template choosing one was
    // a promise that broke on the first tee. Sides, team score entry and team
    // leaderboards all exist now, so the ban is lifted and replaced by the
    // condition that actually matters: whatever a template picks must be a
    // format the app can run end to end.
    for (const t of TOURNAMENT_TEMPLATES) {
      for (const r of t.rounds) {
        expect(PLAYABLE_FORMAT_NAMES, `${t.key} picks a format that can't be run`).toContain(
          r.format,
        );
      }
    }
    // And the member-guest round robin is the reason it was lifted.
    expect(byKey("member-guest-rr").rounds.every((r) => r.format === "Four-Ball")).toBe(true);
  });

  it("start-from-scratch is exactly the plain defaults", () => {
    expect(byKey("custom").settings).toEqual(DEFAULT_SETTINGS);
  });
});

/**
 * A START STORES WHAT IT SAYS (ruling 3 of RD-08, 14 Dec 2026). "Stroke Play" is a club's ordinary medal, which is net; the round robin's
 * card said net and stored gross, so no match in it gave a stroke.
 */
describe("what a start's card says its scoring is, is what it stores", () => {
  const start = (key: string) => TOURNAMENT_TEMPLATES.find((t) => t.key === key)!;
  it("Stroke Play and the round robin say net, and store net", () => {
    for (const key of ["club-championship", "league-round"]) {
      expect(start(key).blurb, key).toMatch(/, net: strokes are given at the Rules allowance/);
      expect(start(key).rounds.map((r) => r.scoringBasis), key).toEqual(["net"]);
    }
  });
  it("and so does every other start whose card says net; none says gross", () => {
    const saysNet = TOURNAMENT_TEMPLATES.filter((t) => /\bnet\b/i.test(t.blurb));
    expect(saysNet.map((t) => t.key)).toEqual(expect.arrayContaining(["club-championship", "league-round", "knockout"]));
    for (const t of saysNet) expect(t.rounds.map((r) => r.scoringBasis), t.key).toEqual(t.rounds.map(() => "net"));
    expect(TOURNAMENT_TEMPLATES.flatMap((t) => t.rounds).filter((r) => r.scoringBasis === "gross")).toEqual([]);
  });
});

describe("the knockout start (RD-05)", () => {
  it("is singles match play in a bracket, net, for everybody entered", () => {
    const knockout = templateFor("knockout");
    expect(knockout.key).toBe("knockout");
    expect(knockout.rounds).toEqual([{ type: "Bracket Stage", format: "Match Play", scoringBasis: "net", holes: 18 }]);
    expect(knockout.settings.attendanceMode, "a knockout does not ask who is in this week").toBe("everyone");
  });

  it("is suggested for a knockout and not for a single round", () => {
    expect(suggestedFor("knockout").map((t) => t.key)).toContain("knockout");
    expect(suggestedFor("single").map((t) => t.key)).not.toContain("knockout");
    expect(suggestedFor("single").map((t) => t.key)).toContain("club-championship");
  });
});

describe("course requirements implied by templates", () => {
  it("flags which templates will need a course before scoring", () => {
    // Gross match play needs none; anything scored against par, or given
    // strokes, does.
    const needs = (k: string) => {
      const t = TOURNAMENT_TEMPLATES.find((x) => x.key === k)!;
      return needsCourseData([{ format: t.rounds[0].format, scoringBasis: t.rounds[0].scoringBasis }]);
    };
    // Net since ruling 3 of RD-08 (14 Dec 2026): strokes fall by the stroke index, so it needs the card.
    expect(needs("league-round")).toBe(true); // net match play
    expect(needsCourseData([{ format: "Match Play", scoringBasis: "gross" }]), "CONTROL: gross match play needs none").toBe(false);
    expect(needs("club-championship")).toBe(true); // stroke play
    expect(needs("member-guest")).toBe(true); // net match play
    expect(needs("charity-day")).toBe(true); // Stableford
  });
});

describe("templateFor", () => {
  it("resolves a known key", () => {
    expect(templateFor("league-round").key).toBe("league-round");
  });

  it("falls back rather than throwing on anything unknown", () => {
    // An old link or a typo must never block creating a tournament.
    expect(templateFor("no-such-template").key).toBe(DEFAULT_TEMPLATE_KEY);
    expect(templateFor(null).key).toBe(DEFAULT_TEMPLATE_KEY);
    expect(templateFor(undefined).key).toBe(DEFAULT_TEMPLATE_KEY);
    expect(templateFor("").key).toBe(DEFAULT_TEMPLATE_KEY);
  });
});

/**
 * WHICH TEMPLATE APPLIES NOTHING IS A PROPERTY, NOT A COMPARISON.
 *
 * `createEvent` decides whether to apply a template's settings and rounds. It
 * used to ask `template.key !== DEFAULT_TEMPLATE_KEY`, which is correct only
 * while the default entry and the blank entry are the same one. They are
 * today, by naming coincidence.
 *
 * That is the exact shape that produced a real, silent bug elsewhere:
 * `hasColours` inferred that a club had chosen its colours from
 * `themeKey !== DEFAULT_THEME`, and when the default moved from "sunset" to
 * "verdigris" the entire existing customer base flipped to "already branded"
 * and stopped being offered the branding prompt. Nothing went red, because
 * nothing was comparing the two ideas.
 *
 * So this asserts the two ideas are ALLOWED to differ and that the code reads
 * the right one. Make the default a real template — a club championship, say —
 * and the old comparison would silently apply nothing to every tournament
 * created from a NAMED template while these assertions still passed. Only the
 * last one here catches that.
 */
describe("the blank template is marked, not inferred", () => {
  it("marks exactly one template as blank", () => {
    const blank = TOURNAMENT_TEMPLATES.filter((t) => t.blank);
    expect(blank.map((t) => t.key)).toEqual(["custom"]);
  });

  it("gives every other template something to apply", () => {
    for (const t of TOURNAMENT_TEMPLATES.filter((t) => !t.blank)) {
      expect(t.rounds.length, `${t.key} is not blank but starts no rounds`).toBeGreaterThan(0);
    }
  });

  /**
   * The one that would have caught the old code. `createEvent` must decide on
   * `blank`, not on a comparison with the default key — those agree today and
   * are not the same question.
   */
  it("is what createEvent reads", () => {
    const src = readSource("src/app/actions/tournament.ts");
    expect(
      src,
      "createEvent infers 'applies nothing' from the default key again — " +
        "that is only correct while the default and the blank entry coincide",
    ).not.toMatch(/template\.key\s*!==\s*DEFAULT_TEMPLATE_KEY/);
    expect(src, "createEvent no longer reads template.blank").toMatch(/!template\.blank/);
  });
});
