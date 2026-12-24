import { describe, expect, it } from "vitest";
import { asksItsMatches, launchCardsRefusal, matchesWithNoCard, missingCardsNotice, missingCardsRefusal, movedCardRefusal, roundCardStatus, staysAsItIsRefusal, type CardSource } from "../round-card-status";

/**
 * WHETHER A ROUND HAS THE CARD ITS FORMAT SCORES WITH (Ajay, 2026-09-28).
 *
 * Only "missing" stops a launch, so every way this could refuse a round that is
 * perfectly playable is asserted as a CONTROL beside the way it should refuse —
 * "a guard that refuses a real golf course is worse than no guard".
 */
const card = (over: Partial<CardSource> = {}): CardSource => ({ name: "zz-Links", hasCard: true, hasIndex: true, unchecked: false, ...over });
const medal = { format: "Stroke Play", scoringBasis: "net" };
const grossMatch = { format: "Match Play", scoringBasis: "gross" };
const netMatch = { format: "Match Play", scoringBasis: "net" };
const base = { roundVenue: null, eventCard: null, matchVenues: null, unchosen: false, openCourse: false };

describe("a round that needs a card", () => {
  it("is ready when the tournament has one", () => {
    expect(roundCardStatus({ ...base, round: medal, eventCard: card() })).toBe("ready");
  });

  it("is missing when nothing resolves — the one status that stops launch", () => {
    expect(roundCardStatus({ ...base, round: medal })).toBe("missing");
    expect(roundCardStatus({ ...base, round: netMatch })).toBe("missing");
  });

  it("is missing when ITS OWN venue has no card, even though the home course does", () => {
    // Falling back would score a round played at Ardmore against the home
    // course's pars — the silent wrong-course case this exists to stop.
    const status = roundCardStatus({ ...base, round: medal, roundVenue: card({ name: "zz-Ardmore", hasCard: false }), eventCard: card() });
    expect(status).toBe("missing");
  });

  it("is missing when it is returned on cards, the tournament has two carded courses and names neither, and the round names none", () => {
    // Called ready until 19 Dec 2026. It has no match to say where it was played, so it had no card and took the first set of tees in the list.
    expect(roundCardStatus({ ...base, round: medal, unchosen: true })).toBe("missing");
  });

  it("is missing when it is a round of matches and one of them names no course, or none is drawn yet", () => {
    // Called ready until 19 Dec 2026 because the tournament HAD courses: it was published, and scored off the first set in the list.
    const matches = { ...base, round: netMatch, unchosen: true };
    expect(roundCardStatus({ ...matches, matchVenues: [] })).toBe("missing");
    expect(roundCardStatus({ ...matches, matchVenues: [null, null] })).toBe("missing");
    expect(roundCardStatus({ ...matches, matchVenues: [card(), null] })).toBe("missing");
  });

  it("is missing when players choose, it is returned on cards and the tournament has several courses: no match will name one", () => {
    expect(roundCardStatus({ ...base, round: medal, openCourse: true, unchosen: true })).toBe("missing");
  });

  it("is unchecked — a warning, not a stop — on an imported card nobody confirmed", () => {
    expect(roundCardStatus({ ...base, round: medal, eventCard: card({ unchecked: true }) })).toBe("unchecked");
  });
});

describe("CONTROLS — a round that must never be refused", () => {
  it("gross match play needs no card at all", () => {
    expect(roundCardStatus({ ...base, round: grossMatch })).toBe("not-needed");
  });

  it("a tournament where players choose the course names it per match", () => {
    expect(roundCardStatus({ ...base, round: medal, openCourse: true })).toBe("ready");
    expect(roundCardStatus({ ...base, round: netMatch, openCourse: true, matchVenues: [null, null], unchosen: true })).toBe("ready");
  });

  it("a round of matches with no venue of its own is scored per match, where every match names its course", () => {
    expect(roundCardStatus({ ...base, round: netMatch, matchVenues: [card(), card({ name: "zz-Ardmore" })], unchosen: true })).toBe("ready");
  });

  it("a round at its own carded venue is ready whatever the tournament holds", () => {
    expect(roundCardStatus({ ...base, round: medal, roundVenue: card({ name: "zz-Ardmore" }) })).toBe("ready");
  });
});

describe("a card with pars and no stroke index (an import without one)", () => {
  const noIndex = card({ hasIndex: false });

  it("stops a net or Stableford round: strokes cannot be placed (Rules of Handicapping 6.2)", () => {
    expect(roundCardStatus({ ...base, round: medal, eventCard: noIndex })).toBe("missing");
    expect(roundCardStatus({ ...base, round: netMatch, roundVenue: noIndex })).toBe("missing");
    expect(roundCardStatus({ ...base, round: { format: "Stableford", scoringBasis: "stableford" }, eventCard: noIndex })).toBe("missing");
  });

  it("CONTROL: a gross stroke round on the same card is ready, it needs par only", () => {
    expect(roundCardStatus({ ...base, round: { format: "Stroke Play", scoringBasis: "gross" }, eventCard: noIndex })).toBe("ready");
  });

  it("a match's own course without an index does not excuse a net round, one with an index does", () => {
    expect(roundCardStatus({ ...base, round: netMatch, matchVenues: [card(), noIndex], unchosen: true })).toBe("missing");
    expect(roundCardStatus({ ...base, round: netMatch, matchVenues: [card(), card()], unchosen: true })).toBe("ready");
  });
});

describe("the matches are read for a round exactly where they decide its answer", () => {
  const cards = [null, card(), card({ hasIndex: false }), card({ hasCard: false }), card({ unchecked: true })];
  const gross = { format: "Stroke Play", scoringBasis: "gross" };
  const cases = [medal, gross, grossMatch, netMatch].flatMap((round) =>
    cards.flatMap((roundVenue) =>
      cards.flatMap((eventCard) => [true, false].flatMap((openCourse) => [true, false].map((unchosen) => ({ round, roundVenue, eventCard, openCourse, unchosen })))),
    ),
  );

  it("asked in every case where what the matches name changes the answer, and in no other", () => {
    const wrong = cases.filter((c) => {
      const named = roundCardStatus({ ...c, matchVenues: [card()] });
      const decides = [[], [null], [card(), null]].some((matchVenues) => roundCardStatus({ ...c, matchVenues }) !== named);
      return decides !== asksItsMatches(c);
    });
    expect(wrong).toEqual([]);
    // CONTROL: both happen. Four rounds, five cards each way, open or not, chosen or not.
    expect(cases).toHaveLength(400);
    // Net medal and net matches each on no card, no index or no pars; the gross medal on no card or no pars; twice for `unchosen`.
    expect(cases.filter(asksItsMatches)).toHaveLength(16);
  });

  it("a round with its course, or a gross match that needs no card, is never asked", () => {
    expect(asksItsMatches({ ...base, round: netMatch, eventCard: card() })).toBe(false);
    expect(asksItsMatches({ ...base, round: netMatch, roundVenue: card() })).toBe(false);
    expect(asksItsMatches({ ...base, round: grossMatch })).toBe(false);
    expect(asksItsMatches({ ...base, round: netMatch })).toBe(true);
  });
});

describe("a match at a course of its own (L1, L2)", () => {
  const noIndex = card({ name: "zz-Bare", hasIndex: false });
  const at = (venue: CardSource | null, hasResult = false) => ({ venue, hasResult });

  it("a net match with no result at a course with no stroke index is found, whatever stands beside it", () => {
    const bare = at(noIndex);
    expect(matchesWithNoCard(netMatch, [at(card()), bare, at(null)])).toEqual([bare]);
    expect(matchesWithNoCard(netMatch, [at(card({ hasCard: false, hasIndex: false }))])).toHaveLength(1);
  });

  it("CONTROLS a gross match needs no card, a match that names no course is the round's to answer, and a result stands", () => {
    expect(matchesWithNoCard(grossMatch, [at(noIndex)])).toEqual([]);
    expect(matchesWithNoCard(netMatch, [at(null), at(card()), at(noIndex, true)])).toEqual([]);
  });

  const TAIL = "Add the card in the course library on Event details, or press Change for this match on Score entry and choose another course, then";
  const one = { label: "Round 1", course: "zz-Bare", matches: [{ course: "zz-Bare", count: 1, named: "zz-Pat v zz-Quin" }] };

  it("publishing names the match and its course, never the round at that course, and says the way out once", () => {
    expect(launchCardsRefusal([one])).toBe(`zz-Pat v zz-Quin in Round 1 is at zz-Bare, which has no course card with par and stroke index, and this round is scored with them. ${TAIL} publish.`);
    const two = { ...one, matches: [{ course: "zz-Bare", count: 3, named: "" }, { course: "zz-Moor", count: 1, named: "" }] };
    expect(launchCardsRefusal([two])).toBe(
      "3 matches in Round 1 are at zz-Bare, which has no course card with par and stroke index, and this round is scored with them. " +
        `A match in Round 1 is at zz-Moor, which has no course card with par and stroke index, and this round is scored with them. ${TAIL} publish.`,
    );
    expect(missingCardsRefusal([one]), "a round with its card is never told it needs one").toBeNull();
    expect(missingCardsNotice([one])).toEqual({ title: "A course card is missing", words: launchCardsRefusal([one]), library: true });
  });

  it("a round without its own card and a match without its are both said", () => {
    const bare = { label: "Round 2", course: "zz-Ardmore" };
    expect(launchCardsRefusal([bare, one])).toBe(`${missingCardsRefusal([bare])} ${launchCardsRefusal([one])}`);
    expect(launchCardsRefusal([])).toBeNull();
  });

  const SCORING = { as: "gross", again: "scoring", asksAnOrganizer: false } as const;
  const MEDAL = { as: "Stroke Play", again: "format", asksAnOrganizer: false } as const;

  it("a gross round that may not go net says it stays gross, and why: the round's own course first", () => {
    expect(staysAsItIsRefusal(one, false, SCORING)).toBe(`Round 1 stays gross: zz-Pat v zz-Quin is at zz-Bare, which has no course card with par and stroke index. ${TAIL} change the scoring again.`);
    expect(staysAsItIsRefusal({ label: "Round 1", course: "zz-Moor" }, true, SCORING)).toBe(
      "Round 1 stays gross: zz-Moor has no course card with par and stroke index. Add the card in the course library on Event details, then change the scoring again.",
    );
    expect(staysAsItIsRefusal({ label: "Round 1", course: "", unchosen: true }, true, SCORING)).toBe(
      "Round 1 stays gross: the tournament has more than one course, so choose this round's by name, then change the scoring again.",
    );
  });

  /** The words of the golf ruling of 24 Dec 2026, thirteenth sheet, 1, typed here and not built from the code's own pieces. */
  it("a round whose new format its card cannot score says which format it stays, and the control to press again", () => {
    expect(staysAsItIsRefusal({ label: "Round 1", course: "zz links" }, true, MEDAL)).toBe(
      "Round 1 stays Stroke Play: zz links has no course card with par and stroke index. Add the card in the course library on Event details, then change the format again.",
    );
    expect(staysAsItIsRefusal({ label: "Round 1", course: "zz links" }, true, { ...MEDAL, asksAnOrganizer: true })).toBe(
      "Round 1 stays Stroke Play: zz links has no course card with par and stroke index. Ask an Organizer to add its card in Event details → Courses, then change the format again.",
    );
    expect(staysAsItIsRefusal({ label: "Week 3", course: "" }, true, MEDAL)).toContain("Week 3 stays Stroke Play: the tournament's own course has no course card");
  });

  it("an assistant is never sent to a course library, whichever course has no card", () => {
    for (const itself of [true, false]) {
      const said = staysAsItIsRefusal(one, itself, { ...MEDAL, asksAnOrganizer: true });
      expect(said).toContain("Ask an Organizer to add");
      expect(said).not.toContain("library");
      expect(said.endsWith("then change the format again.")).toBe(true);
    }
  });
});

describe("the words a published round's move is refused with", () => {
  it("names the round, the course and what is missing, and says what to do", () => {
    const said = movedCardRefusal({ label: "Round 2", course: "zz-Ardmore" });
    expect(said).toContain("Round 2 stays where it is: zz-Ardmore has no course card");
    expect(said).toContain("par and stroke index");
    expect(said).toContain("Add the card in the course library");
  });

  it("a player or an assistant moving his match is sent to an Organizer, and never to a course library he has not got", () => {
    const said = movedCardRefusal({ label: "Your match", course: "zz-Ardmore" }, true);
    expect(said).toBe(
      "Your match stays where it is: zz-Ardmore has no pars and stroke index yet. Ask an Organizer to add its card in Event details → Courses, then choose the course again.",
    );
    expect(said).not.toContain("library");
  });

  it("a round put back to no course, where the tournament has several and none of its own, is asked to choose one", () => {
    const said = movedCardRefusal({ label: "Round 2", course: "", unchosen: true });
    expect(said).toContain("Round 2 stays where it is");
    expect(said).toContain("choose this round's by name");
    expect(said).not.toContain("course library");
  });

  it("never leaves a blank where the course has no name", () => {
    expect(movedCardRefusal({ label: "Round 2", course: "" })).toContain("stays where it is: the tournament's own course has no course card");
  });
});

describe("the words a launch is stopped with", () => {
  const bare = { label: "Round 1", course: "zz-Ardmore" };
  const two = { label: "Round 2", course: "", unchosen: true };

  it("nothing missing says nothing", () => {
    expect(missingCardsRefusal([])).toBeNull();
  });

  it("a round with no course chosen is told to choose one, not to type a card", () => {
    expect(missingCardsRefusal([two])).toBe("Round 2 has no course, and the tournament has more than one. Choose its course on Rounds & formats before publishing.");
    expect(missingCardsRefusal([two, { ...two, label: "Round 3" }])).toContain("Round 2 and Round 3 have no course");
  });

  it("a course with no card is still asked for its card, and both are said when both are true", () => {
    const card = missingCardsRefusal([bare]);
    expect(card).toContain("Round 1 at zz-Ardmore needs its course card");
    expect(card).not.toContain("more than one");
    expect(missingCardsRefusal([bare, two])).toBe(`${card} ${missingCardsRefusal([two])}`);
  });

  it("the notice on Rounds & formats offers the course library only where a card is what is missing", () => {
    expect(missingCardsNotice([])).toBeNull();
    expect(missingCardsNotice([bare])).toEqual({ title: "A course card is missing", words: missingCardsRefusal([bare]), library: true });
    expect(missingCardsNotice([two])).toEqual({ title: "A round has no course chosen", words: missingCardsRefusal([two]), library: false });
    expect(missingCardsNotice([two, bare])).toEqual({ title: "A course card is missing, and a round has no course chosen", words: missingCardsRefusal([two, bare]), library: true });
  });
});
