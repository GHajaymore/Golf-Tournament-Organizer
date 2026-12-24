import { describe, expect, it } from "vitest";
import { asThePageShowed, cleanReportShowed, cleanShowed, NOTHING_TO_TAKE_BACK, reportAsThePageShowed, reportShown, resultAsShown, type PressedAs, type ReportShown } from "@/lib/domain/drawn-as-seen";
import { playOffShows } from "@/lib/domain/knockout-ties";

/**
 * TWO STAFF ON THE SAME KNOCKOUT TIE, BY HAND (Golf Product Lead, 24 Dec 2026, thirteenth sheet, item 4). The table of the ruling, line by
 * line, and its sentences written out here and not imported. What the doors do with the answer is `two-desks-on-one-tie.audit.test.ts`'s.
 *
 *   npx vitest run src/lib/__tests__/two-desks-on-one-tie-by-hand.test.ts
 */
const ANN = "zz-ann";
const DEE = "zz-dee";
const NOBODY = "";
const stands = (now: string) => ({ now, stands: now === ANN ? "zz-Ann beat zz-Dee" : now === DEE ? "zz-Dee beat zz-Ann" : "" });
const drew = (winnerId: string, showed: string): PressedAs => ({ press: "winner", winnerId, showed });
const list = (showed: string): PressedAs => ({ press: "first", showed });
const undo = (showed: string): PressedAs => ({ press: "take back", showed });

const A = "That tie already has a result: zz-Ann beat zz-Dee, so nothing was recorded. Reload to see the draw as it is.";
const B = "That result has changed since this page was loaded: zz-Dee beat zz-Ann, so nothing was taken back. Reload to see the draw as it is.";
const C = "That result was taken back since this page was loaded, so nothing was recorded. Reload to see the draw as it is.";
const NONE = "That tie has no result to take back.";

describe("what the page showed, what is in, and the press", () => {
  const TAKEN: [string, string, PressedAs, string][] = [
    ["nobody, nobody in, Ann", NOBODY, drew(ANN, NOBODY), "record"],
    ["nobody, nobody in, the To play list", NOBODY, list(NOBODY), "record"],
    ["nobody, Ann in, Ann on the draw: two desks agree", ANN, drew(ANN, NOBODY), "in already"],
    ["Ann, Ann in, Ann again", ANN, drew(ANN, ANN), "take back"],
    ["Ann, Ann in, Undo", ANN, undo(ANN), "take back"],
    ["Ann, Ann in, Dee", ANN, drew(DEE, ANN), "change"],
    ["Ann, Dee in, Dee: two desks agree", DEE, drew(DEE, ANN), "in already"],
  ];
  it.each(TAKEN)("%s", (_, now, pressed, does) => {
    expect(asThePageShowed(stands(now), pressed)).toEqual({ ok: true, does });
  });

  const REFUSED: [string, string, PressedAs, string][] = [
    ["nobody, Ann in, Dee on the draw", ANN, drew(DEE, NOBODY), A],
    ["nobody, Ann in, the To play list, whoever it names", ANN, list(NOBODY), A],
    ["Ann, Dee in, Ann again", DEE, drew(ANN, ANN), B],
    ["Ann, Dee in, Undo", DEE, undo(ANN), B],
    ["Ann, nobody in, Dee", NOBODY, drew(DEE, ANN), C],
    ["Ann, nobody in, Ann again", NOBODY, drew(ANN, ANN), NONE],
    ["Ann, nobody in, Undo", NOBODY, undo(ANN), NONE],
  ];
  it.each(REFUSED)("REFUSED: %s", (_, now, pressed, error) => {
    expect(asThePageShowed(stands(now), pressed)).toEqual({ ok: false, error });
  });

  it("the sentence for a tie with no result has one home", () => expect(NOTHING_TO_TAKE_BACK).toBe(NONE));

  /** Every state and every press of two players: what the table says of all of them at once. */
  it("nothing is changed or taken back but the result the page showed, and nothing is recorded where the page or the tie holds one", () => {
    let met = 0;
    for (const now of [NOBODY, ANN, DEE]) {
      for (const showed of [NOBODY, ANN, DEE]) {
        for (const pressed of [drew(ANN, showed), drew(DEE, showed), list(showed), undo(showed), { press: "margin", showed, seen: [""], typed: "3&2" } as const]) {
          const does = resultAsShown(now, pressed);
          met += 1;
          if (does === "change" || does === "take back") expect([now, showed], JSON.stringify(pressed)).toEqual([now || ANN, now]);
          if (does === "record") expect([now, showed]).toEqual([NOBODY, NOBODY]);
          if (does === "in already") expect(pressed.press === "winner" && pressed.winnerId).toBe(now);
          // A second press of a name is a take-back only on a page that shows that name.
          if (does === "take back" && pressed.press === "winner") expect(pressed.winnerId).toBe(showed);
        }
      }
    }
    expect(met).toBe(45);
  });

  it("a margin is one player's win: kept for the winner the page showed while he is the winner, and for nobody else", () => {
    const margin = (showed: string): PressedAs => ({ press: "margin", showed, seen: [""], typed: "3&2" });
    expect(asThePageShowed(stands(ANN), margin(ANN))).toEqual({ ok: true, does: "change" });
    const not = { ok: false, error: "That tie's winner was changed or taken back after this page was drawn, so this margin was not kept. Reload the draw and type it again." };
    for (const [now, showed] of [[DEE, ANN], [NOBODY, ANN], [ANN, NOBODY], [NOBODY, NOBODY]]) expect(asThePageShowed(stands(now), margin(showed)), `${now}/${showed}`).toEqual(not);
  });
});

/**
 * A MARGIN SAYS THE MARGIN ITS BOX SHOWED (Golf Product Lead, 24 Dec 2026, fourteenth sheet, section 2, and the seventeenth, whose sentences
 * these are). `stands` gains the margin that is in; the press gains every margin its page saw, the newest first, and what was typed. The
 * winner is asked first; then the margin already in, typed again, is a yes that writes nothing; then the margin in has to be one the page
 * saw, or it goes back with the refusal for the box to show.
 */
describe("a margin typed, the margins its page saw, and the margin that is in", () => {
  type Seen = readonly [string, ...string[]];
  const holds = (now: string, margin: string) => ({ ...stands(now), margin });
  const box = (showed: string, seen: Seen, typed: string) => ({ press: "margin" as const, showed, seen, typed });
  const TYPED = (now: string, typed: string) => `Changed to ${now} on another screen. You typed ${typed}: type it again to replace it.`;
  const CLEARED = (now: string) => `Changed to ${now} on another screen. You cleared it: clear it again to replace it.`;
  const ANOTHER_WINNER = "That tie's winner was changed or taken back after this page was drawn, so this margin was not kept. Reload the draw and type it again.";

  /** What is in, what the page saw, what was typed: all beside Ann. */
  const TAKEN: [string, string, Seen, string, string][] = [
    ["CONTROL M1. none, none, 3&2", "", [""], "3&2", "change"],
    ["M3. 3&2, none, 3&2: two desks agree", "3&2", [""], "3&2", "in already"],
    ["CONTROL M6. 3&2, its own 3&2, 3&1", "3&2", ["3&2"], "3&1", "change"],
    ["CONTROL. 3&2, 3&2, the box emptied", "3&2", ["3&2"], "", "change"],
    ["none, 3&2, the box emptied: two desks agree", "", ["3&2"], "", "in already"],
    ["M11. 3&2 landed and its answer was lost, over none; 3&1: she typed the 3&2 herself", "3&2", ["3&2", ""], "3&1", "change"],
    ["3d. 1 up, and her own 3&2 was lost and never landed over it; 3&1", "1 up", ["3&2", "1 up"], "3&1", "change"],
    ["5b. W/O, W/O, 3&2: a walkover is put right like any margin", "W/O", ["W/O"], "3&2", "change"],
  ];
  it.each(TAKEN)("%s", (_, now, seen, typed, does) => {
    expect(asThePageShowed(holds(ANN, now), box(ANN, seen, typed))).toEqual({ ok: true, does });
  });

  const REFUSED: [string, string, Seen, string, string][] = [
    ["M2. 3&2, none, 2&1", "3&2", [""], "2&1", TYPED("3&2", "2&1")],
    ["M4. none, 3&2, 2&1", "", ["3&2"], "2&1", TYPED("no margin", "2&1")],
    ["M5. 2&1, 3&2, the box emptied", "2&1", ["3&2"], "", CLEARED("2&1")],
    ["M7. 2&1, its own 3&2, 3&1", "2&1", ["3&2"], "3&1", TYPED("2&1", "3&1")],
    ["M8. 1 up on another record, none, 2&1", "1 up", [""], "2&1", TYPED("1 up", "2&1")],
    ["CONTROL 3d. a colleague's 2&1, over her own lost 3&2 and none; 3&1", "2&1", ["3&2", ""], "3&1", TYPED("2&1", "3&1")],
    ["CONTROL 5b. W/O, none, 3&2", "W/O", [""], "3&2", TYPED("W/O", "3&2")],
  ];
  it.each(REFUSED)("REFUSED, and what is in goes back with it: %s", (_, now, seen, typed, error) => {
    expect(asThePageShowed(holds(ANN, now), box(ANN, seen, typed))).toEqual({ ok: false, error, changed: { result: now } });
  });

  it("CONTROL M9. the winner is asked first, whatever the margins are, the very one typed among them", () => {
    for (const winner of [DEE, NOBODY]) {
      for (const margin of ["", "3&2"]) expect(asThePageShowed(holds(winner, margin), box(ANN, ["3&2"], "3&2")), `${winner}/${margin}`).toEqual({ ok: false, error: ANOTHER_WINNER });
    }
  });

  /** Every winner and margin that is in, shown and typed: what the ruling says of all of them at once. */
  it("a margin is changed only where the page showed that winner and that margin, and a yes that writes nothing is for what is in", () => {
    const MARGINS = ["", "3&2", "2&1"];
    const met = { change: 0, "in already": 0, refused: 0 };
    for (const now of [NOBODY, ANN, DEE]) for (const showed of [NOBODY, ANN, DEE]) for (const margin of MARGINS) for (const shows of MARGINS) for (const typed of MARGINS) {
      const answer = asThePageShowed(holds(now, margin), box(showed, [shows], typed));
      const right = now === NOBODY || now !== showed ? "refused" : typed === margin ? "in already" : shows === margin ? "change" : "refused";
      met[right] += 1;
      expect(answer.ok ? answer.does : "refused", JSON.stringify({ now, margin, showed, shows, typed })).toBe(right);
    }
    // Two winners a page may show rightly. Of each: 9 typed what is in; of the other 18, one in three was shown it.
    expect(met).toEqual({ change: 12, "in already": 18, refused: 213 });
  });
});

/** The fourteenth sheet, section 1: eight reports a tie of two players may hold (who reported, who won, one of two margins), each against each. */
describe("the report a page showed, and the one that waits", () => {
  const all: ReportShown[] = [ANN, DEE].flatMap((by) => [ANN, DEE].flatMap((winnerId) => ["3&2", ""].map((margin) => ({ by, winnerId, margin }))));
  const said = "zz-Dee reported beating zz-Ann 1 up";

  it("only the very same report is answered for: 8 of the 64, for either press", () => {
    for (const press of ["approve", "turn down"] as const) {
      const taken = all.flatMap((waiting) => all.filter((showed) => reportAsThePageShowed({ ...waiting, said }, showed, press).ok).map((showed) => [waiting, showed]));
      expect(taken).toEqual(all.map((one) => [one, one]));
    }
  });
  it("the sentences: what waits now, what was not done, and what to do", () => {
    const [waiting, showed] = [{ by: DEE, winnerId: DEE, margin: "1 up", said }, { by: ANN, winnerId: ANN, margin: "3&2" }];
    expect(reportAsThePageShowed(waiting, showed, "approve")).toEqual({
      ok: false, error: "That report has changed since this page was loaded: zz-Dee reported beating zz-Ann 1 up, so nothing was recorded. Reload to see the report as it is.",
    });
    expect(reportAsThePageShowed(waiting, showed, "turn down")).toEqual({
      ok: false, error: "That report has changed since this page was loaded: zz-Dee reported beating zz-Ann 1 up, so nothing was turned down. Reload to see the report as it is.",
    });
  });
});

describe("what a page sends", () => {
  it("a player's id or nobody is read; anything else does not say, and is never read as nobody", () => {
    expect([cleanShowed(ANN), cleanShowed("")]).toEqual([ANN, ""]);
    for (const raw of [undefined, null, 0, false, [], [ANN], { not: "" }, "x".repeat(10_000)]) expect(cleanShowed(raw), String(raw).slice(0, 20)).toBeNull();
  });

  it("a report is read only where all three of its facts are said, and nothing sent beside them is kept", () => {
    const shown: ReportShown = { by: DEE, winnerId: ANN, margin: "" };
    expect(cleanReportShowed(shown)).toEqual(shown);
    expect(cleanReportShowed({ ...shown, extra: "x" })).toEqual(shown);
    for (const raw of [undefined, null, "", ANN, 0, [], [DEE, ANN, ""], {}, { by: DEE, winnerId: ANN }, { by: DEE, margin: "" }, { winnerId: ANN, margin: "" }, { ...shown, margin: null }, { ...shown, by: [DEE] }]) {
      expect(cleanReportShowed(raw), JSON.stringify(raw)).toBeNull();
    }
    expect(reportShown({ reportedById: DEE, winnerId: ANN, result: "3 and 2" }), "the margin as the row holds it").toEqual({ by: DEE, winnerId: ANN, margin: "3 and 2" });
  });

  /** The play-off for third is a match, so it may be halved or part played: neither is nobody's result in the sense of none. */
  it("the play-off's card says what it shows, and a play-off since changed is not cleared", () => {
    const said = [playOffShows({ state: "to-play", winnerId: "" }), playOffShows({ state: "under-way", winnerId: "" }), playOffShows({ state: "decided", winnerId: "" }), playOffShows({ state: "decided", winnerId: ANN })];
    expect(said).toEqual(["", "under way", "halved", ANN]);
    for (const [at, now] of said.entries()) {
      for (const [showedAt, showed] of said.entries()) {
        const cleared = asThePageShowed({ now, stands: "" }, undo(showed)).ok;
        expect(cleared, `it is "${now}" and the card showed "${showed}"`).toBe(at === showedAt && at > 0);
      }
    }
    // Halved, or part played: nobody beat anybody, so the sentence names nobody.
    expect(asThePageShowed({ now: "halved", stands: "" }, undo(ANN))).toEqual({ ok: false, error: "That result has changed since this page was loaded, so nothing was taken back. Reload to see the draw as it is." });
  });
});
