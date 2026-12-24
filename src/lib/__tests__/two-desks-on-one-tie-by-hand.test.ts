import { describe, expect, it } from "vitest";
import { asThePageShowed, cleanShowed, NOTHING_TO_TAKE_BACK, resultAsShown, type PressedAs } from "@/lib/domain/drawn-as-seen";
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
        for (const pressed of [drew(ANN, showed), drew(DEE, showed), list(showed), undo(showed), { press: "margin", showed } as const]) {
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
    const margin = (showed: string): PressedAs => ({ press: "margin", showed });
    expect(asThePageShowed(stands(ANN), margin(ANN))).toEqual({ ok: true, does: "change" });
    const not = { ok: false, error: "That tie's winner was changed or taken back after this page was drawn, so this margin was not kept. Reload the draw and type it again." };
    for (const [now, showed] of [[DEE, ANN], [NOBODY, ANN], [ANN, NOBODY], [NOBODY, NOBODY]]) expect(asThePageShowed(stands(now), margin(showed)), `${now}/${showed}`).toEqual(not);
  });
});

describe("what a page sends", () => {
  it("a player's id or nobody is read; anything else does not say, and is never read as nobody", () => {
    expect([cleanShowed(ANN), cleanShowed("")]).toEqual([ANN, ""]);
    for (const raw of [undefined, null, 0, false, [], [ANN], { not: "" }, "x".repeat(10_000)]) expect(cleanShowed(raw), String(raw).slice(0, 20)).toBeNull();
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
