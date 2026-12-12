import { describe, it, expect } from "vitest";
import { cardsAtTheClub, visibleSaveNote, lockedSaveNote, type SavedNote } from "@/lib/domain/save-note";
import { roundFigureLabel } from "@/lib/domain/handicap-label";
import { readSource } from "./source";

/**
 * A CARD THAT SAID "SAVED." AND WAS NOT.
 *
 * Walked on 2026-09-11, a two-player round on the console's entry screen.
 * Entered the first card and pressed Save. Picked the second player. Typed
 * their eighteen holes. The footer read
 *
 *     Front 37 · Back 37 · 18/18 holes · Saved.
 *
 * and the database held ONE scorecard. The 74 was never sent.
 *
 * Nothing was wrong with saving. `saveNote` was a plain string, set when a
 * save returned and never cleared — so it was still the first player's, sitting
 * directly after "18/18 holes" on somebody else's card. Under
 * `scoreEntryWindow: "after"` this screen keeps a partial card on the device
 * and sends nothing until the scorer asks, so there was no request to notice
 * missing and no error to read.
 *
 * The reason it is a rule here rather than a `setSaveNote("")` in the click
 * handlers: five places in that component mutate the cards, and a sixth added
 * later would not know. Derived, so it cannot be forgotten.
 */
const note = (over: Partial<SavedNote> = {}): SavedNote => ({
  text: "Saved.",
  cards: '{"a":[4,4],"b":[null,null]}',
  playerId: "a",
  ...over,
});

describe("how long Saved. is allowed to stay on the screen", () => {
  it("stands while nothing has changed since the save", () => {
    expect(visibleSaveNote(note(), '{"a":[4,4],"b":[null,null]}', "a")).toBe("Saved.");
  });

  it("goes the moment the card it described is edited", () => {
    /**
     * The dangerous half. This is the state that loses a round: the scorer
     * types and the screen goes on saying the card is in.
     */
    expect(visibleSaveNote(note(), '{"a":[4,5],"b":[null,null]}', "a")).toBe("");
  });

  it("goes when ANOTHER player's card is edited, not just the visible one", () => {
    /**
     * The hole-by-hole view saves every player in the tee group at once, so a
     * note about four cards has to stop being true when any of the four
     * changes. Comparing only the card on screen would leave it standing over
     * three rounds that no longer match what was sent.
     */
    expect(visibleSaveNote(note(), '{"a":[4,4],"b":[5,null]}', "a")).toBe("");
  });

  it("goes when the scorer moves to a different player", () => {
    // Merely wrong rather than costly on its own — and it is what made the
    // case above so easy to believe.
    expect(visibleSaveNote(note(), '{"a":[4,4],"b":[null,null]}', "b")).toBe("");
  });

  it("says nothing at all before the first save", () => {
    expect(visibleSaveNote(null, "{}", "a")).toBe("");
    expect(visibleSaveNote(undefined, "{}", "a")).toBe("");
  });

  it("carries the longer wording through unchanged", () => {
    /**
     * The locked-card message is the one that actually needs reading — it
     * names cards that were skipped. Truncating or re-deriving it here would
     * be a second copy of wording the caller already owns.
     */
    const long = "Not saved — Ada Byron is already approved. An organizer can reopen it below to correct it.";
    expect(visibleSaveNote(note({ text: long }), '{"a":[4,4],"b":[null,null]}', "a")).toBe(long);
  });

  it("does not treat a different serialisation as the same cards", () => {
    // Key order is stable because the same object is stringified both times;
    // this pins that the comparison is on the string and nothing clever.
    expect(visibleSaveNote(note(), '{"b":[null,null],"a":[4,4]}', "a")).toBe("");
  });
});

/**
 * And the screen has to actually ASK.
 *
 * The pure tests above hand the state in, so they cannot see the component
 * keeping its own string again — which is precisely the shape the bug had.
 */
describe("what the entry screen does with it", () => {
  const src = () => readSource("src/components/StrokePlayEntry.tsx");

  it("derives the note rather than storing one", () => {
    expect(src()).toMatch(/visibleSaveNote\(saved, JSON\.stringify\(cards\), playerId\)/);
  });

  it("keeps no setter that could leave a stale note behind", () => {
    /**
     * `setSaveNote` was the whole defect. Its absence is the assertion — an
     * absence check is the safe direction here, and it cannot be satisfied by
     * a comment, since `readSource` strips those.
     */
    expect(src()).not.toMatch(/setSaveNote/);
  });

  it("records what was sent, not merely that something was", () => {
    // Without the cards and the player, there is nothing to compare against
    // and the note is back to standing for ever.
    // The cards may be what was sent or what the server answered with (the
    // "after" the note is true of); the guarantee is that EVERY note carries a
    // serialised card state and the player, whatever the variable is called.
    const s = src();
    const blocks = s.split("setSaved({").slice(1).map((b) => b.slice(0, b.indexOf("});")));
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) {
      const m = b.match(/cards: (JSON\.stringify\([^)]*\)|(\w+),)/);
      expect(m).not.toBeNull();
      const v = m![2];
      if (v) expect(s).toMatch(new RegExp(`const ${v}\\b[^=]*= (JSON\\.stringify|cardsAtTheClub)\\(`));
      expect(b).toMatch(/playerId,/);
    }
  });
});

/**
 * AN APPROVED CARD IS SKIPPED, AND THE NOTE MAY NOT OPEN WITH "SAVED" OVER IT.
 *
 * Walked 2026-10-08 (grid cell T11): the committee corrected Bea's 2nd hole
 * after the round was closed, pressed Save, and read "Saved. Bea Fix —
 * already approved, so left unchanged" with the correction still on screen.
 * Nothing had been written; the board and the skins money were unchanged.
 */
describe("when approved cards are skipped", () => {
  it("says Not saved when the approved card was the only one", () => {
    const note = lockedSaveNote(["Bea Fix"], 0);
    expect(note).toMatch(/^Not saved/);
    expect(note).not.toMatch(/^Saved/);
    expect(note).toContain("Bea Fix is already approved");
    expect(note).toMatch(/reopen it below/);
  });

  it("says Saved only when another card on the screen was", () => {
    const note = lockedSaveNote(["Bea Fix"], 3);
    expect(note).toMatch(/^Saved — except Bea Fix/);
  });

  it("speaks of several cards in the plural", () => {
    expect(lockedSaveNote(["Ann", "Bea"], 0)).toBe(
      "Not saved — Ann, Bea are already approved. An organizer can reopen them below to correct them.",
    );
  });

  it("is what the entry screen says, with the count of cards it actually sent", () => {
    expect(readSource("src/components/StrokePlayEntry.tsx")).toMatch(
      /lockedSaveNote\(locked\.map\(named\), targets\.length - locked\.length, !!readOnlyBecause\)/,
    );
  });

  it("on a COMPLETED tournament points at Reopen on the dashboard, not at the card's own reopen (WA-7)", () => {
    const note = lockedSaveNote(["Bea Fix"], 0, true);
    expect(note).toBe("Not saved — Bea Fix is already approved. The tournament is completed: reopen it on the dashboard to correct a card.");
    expect(note).not.toMatch(/below/);
    expect(lockedSaveNote(["Bea Fix"], 2, true)).toMatch(/^Saved — except Bea Fix/);
  });
});

/**
 * A TAP MADE WHILE A SAVE IS GOING (12 Dec 2026, CI run 48955991607): Ann and Bea's cards were on their way when Bea's
 * last hole was tapped. The answer came, the screen said "Saved.", and the hole had not been sent: the round read back
 * 17 holes of 18.
 */
describe("a casual card's Saved. is about what the club holds, never about a tap made since", () => {
  const sent = { ann: [4, 4], bea: [5, null] };

  it("is not said over a hole tapped while the save was going, and is said once that hole has gone too", () => {
    const onScreen = JSON.stringify({ ann: [4, 4], bea: [5, 3] });
    const first = note({ cards: cardsAtTheClub(sent, { ann: [4, 4], bea: [5, null] }), playerId: "ann" });
    expect(visibleSaveNote(first, onScreen, "ann")).toBe("");
    const second = note({ cards: cardsAtTheClub({ ann: [4, 4], bea: [5, 3] }, { bea: [5, 3] }), playerId: "ann" });
    expect(visibleSaveNote(second, onScreen, "ann")).toBe("Saved.");
  });

  it("CONTROL: is still said when the answer brought in another phone's hole and nothing was tapped", () => {
    const back = note({ cards: cardsAtTheClub(sent, { bea: [5, 6] }), playerId: "ann" });
    expect(visibleSaveNote(back, JSON.stringify({ ann: [4, 4], bea: [5, 6] }), "ann")).toBe("Saved.");
  });

  it("is what the entry screen's own save asks, with the server's card and not the screen's", () => {
    const src = readSource("src/components/StrokePlayEntry.tsx");
    expect(src).toContain("const after = cardsAtTheClub(cards, storedBy.current);");
    expect(src.match(/storedBy\.current\[[^\]]+\] = [^;]+;/g)).toEqual(["storedBy.current[r.playerId] = r.stored;"]);
  });
});

describe("the picker's figure names the round's own handicap (WA-5)", () => {
  it("prints the index to one decimal and what the player plays off in this round", () => {
    expect(roundFigureLabel({ handicap: 24.6, handicapSource: "manual" }, 35)).toBe("Index 24.6 · plays off 35");
    expect(roundFigureLabel({ handicap: 5, handicapSource: "manual" }, 4)).toBe("Index 5.0 · plays off 4");
    expect(roundFigureLabel({ handicap: -2.4 }, 0)).toBe("Index +2.4 · plays off 0");
  });
  it("says no index when nobody has claimed one, and keeps the old words where a side shares a ball", () => {
    expect(roundFigureLabel({ handicap: 0, handicapSource: "none" }, 12)).toBe("No index · plays off 12");
    expect(roundFigureLabel({ handicap: 12.4 }, undefined)).toBe("hcp 12.4");
  });
});
