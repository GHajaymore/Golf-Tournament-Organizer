import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import type { HoleResult } from "@/lib/domain";
import { BOTH_ABSENT } from "@/lib/domain/absent-pair";
import {
  CHANGE_THE_CONFIRMED_RESULT,
  CHANGING_TAKES_THE_CONFIRMATION_OFF,
  KEEP_THE_CONFIRMED_RESULT,
  confirmationOffWords,
  confirmedSinceWords,
  holesChangedLines,
  holesInWords,
  resultChangedLine,
  sawTheConfirmation,
} from "@/lib/domain/confirmation-seen";
import {
  NOT_FINISHED_TO_CONFIRM,
  NOT_FINISHED_TO_CONFIRM_AT_THE_DESK,
  approvedWords,
  leftOutWords,
  notFinishedToConfirm,
} from "@/lib/domain/match-started-from";

/**
 * A MATCH IS CONFIRMED WHEN IT IS OVER, AND A CONFIRMATION IS NOT TAKEN OFF UNASKED (Golf Product Lead, 27 Dec 2026).
 *
 * Each case is worked from the Rules by counting holes up and holes left by hand, never by asking the code what it thinks:
 * a side that is more holes up than there are holes left has won (Rule 3.2a(3)); a concession is final whenever it is
 * made (Rule 3.2b); a side that is not there at its time has lost (Rule 5.3a).
 *
 * The doors, on real rows: `a-match-is-confirmed-when-it-is-over.audit.test.ts`.
 */

const EIGHTEEN = 18;
/** A card of eighteen with the first holes set, in the order of the card. */
const card = (...first: HoleResult[]): HoleResult[] => first.concat(new Array<HoleResult>(EIGHTEEN).fill(null)).slice(0, EIGHTEEN);
const row = (holes: HoleResult[], more: { forfeitedBy?: string; absentSide?: string } = {}) => ({ holes: JSON.stringify(holes), forfeitedBy: "", absentSide: "", ...more });
/** `n` of one result. */
const of = (n: number, h: HoleResult): HoleResult[] => new Array<HoleResult>(n).fill(h);

describe("which matches have a result to confirm", () => {
  it("won 4&3: four up after fifteen with three left, and the three blanks stay blank", () => {
    // A wins 1 to 4, the next eleven are halved: 4 up after 15, and 18 - 15 = 3 left.
    const fourAndThree = card(...of(4, "A"), ...of(11, "H"));
    expect(fourAndThree.filter((h) => h === null)).toHaveLength(3);
    expect(notFinishedToConfirm(row(fourAndThree), 1, true)).toBeNull();
    expect(notFinishedToConfirm(row(fourAndThree), 1, false)).toBeNull();
  });

  it("2 up after 11 is still being played: seven holes are left and two do not beat seven", () => {
    const live = card("A", "A", ...of(9, "H"));
    expect(live.filter((h) => h !== null)).toHaveLength(11);
    expect(notFinishedToConfirm(row(live), 1, true)).toBe(NOT_FINISHED_TO_CONFIRM_AT_THE_DESK);
    expect(notFinishedToConfirm(row(live), 1, false)).toBe(NOT_FINISHED_TO_CONFIRM);
  });

  it("dormie is not won: 3 up with 3 left can still be halved", () => {
    expect(notFinishedToConfirm(row(card(...of(3, "A"), ...of(12, "H"))), 1, true)).toBe(NOT_FINISHED_TO_CONFIRM_AT_THE_DESK);
  });

  it("nothing entered, no concession, no absence: there is nothing to confirm", () => {
    expect(notFinishedToConfirm(row(card()), 1, true)).toBe(NOT_FINISHED_TO_CONFIRM_AT_THE_DESK);
    expect(notFinishedToConfirm(row([]), 1, false)).toBe(NOT_FINISHED_TO_CONFIRM);
  });

  it("a card that cannot be read is not a finished match", () => {
    expect(notFinishedToConfirm({ holes: "not a card", forfeitedBy: "", absentSide: "" }, 1, false)).toBe(NOT_FINISHED_TO_CONFIRM);
  });

  it("all square after the last hole has a result: the card is right, knockouts too", () => {
    expect(notFinishedToConfirm(row(of(18, "H")), 1, true)).toBeNull();
    // Nine each, one at a time: level after eighteen.
    expect(notFinishedToConfirm(row(Array.from({ length: 18 }, (_, i): HoleResult => (i % 2 === 0 ? "A" : "B"))), 1, false)).toBeNull();
  });

  it("level with one hole left is one going up the last: not over", () => {
    expect(notFinishedToConfirm(row(card(...of(17, "H"))), 1, true)).toBe(NOT_FINISHED_TO_CONFIRM_AT_THE_DESK);
  });

  it("a concession is final at any point, whatever is on the card", () => {
    expect(notFinishedToConfirm(row(card(), { forfeitedBy: "side-b" }), 1, false)).toBeNull();
    // Conceded two down after eleven.
    expect(notFinishedToConfirm(row(card("A", "A", ...of(9, "H")), { forfeitedBy: "side-b" }), 1, true)).toBeNull();
  });

  it("a walkover is the absent side's loss, recorded as the concession it is", () => {
    expect(notFinishedToConfirm(row(card(), { forfeitedBy: "side-a", absentSide: "side-a" }), 1, true)).toBeNull();
  });

  it("one side absent in a league that plays it later has no result yet", () => {
    expect(notFinishedToConfirm(row(card(), { absentSide: "side-a" }), 1, true)).toBe(NOT_FINISHED_TO_CONFIRM_AT_THE_DESK);
  });

  it("neither side came, recorded as such: nobody is waiting for it", () => {
    expect(notFinishedToConfirm(row(card(), { absentSide: BOTH_ABSENT }), 1, true)).toBeNull();
  });

  it("neither side came, and somebody has scored it since: it is the match that is being played", () => {
    expect(notFinishedToConfirm(row(card("A"), { absentSide: BOTH_ABSENT }), 1, true)).toBe(NOT_FINISHED_TO_CONFIRM_AT_THE_DESK);
  });

  it("a nine-hole match won 3&2", () => {
    // A wins 1 to 3, four halved: 3 up after 7 with 2 left.
    const nine: HoleResult[] = [...of(3, "A"), ...of(4, "H"), null, null];
    expect(notFinishedToConfirm(row(nine), 1, false)).toBeNull();
    // 2 up after 7 with 2 left is dormie.
    expect(notFinishedToConfirm(row([...of(2, "A"), ...of(5, "H"), null, null]), 1, false)).toBe(NOT_FINISHED_TO_CONFIRM);
  });

  it("a shotgun match that began on the 10th is counted in the order it was played", () => {
    // Off the 10th: A wins 10 to 13, then 14 to 18 and 1 to 6 are halved. Fifteen played, 4 up, and 7, 8 and 9 are left.
    const off10: HoleResult[] = new Array<HoleResult>(18).fill(null);
    for (let hole = 10; hole <= 13; hole += 1) off10[hole - 1] = "A";
    for (let hole = 14; hole <= 18; hole += 1) off10[hole - 1] = "H";
    for (let hole = 1; hole <= 6; hole += 1) off10[hole - 1] = "H";
    expect(off10.slice(6, 9)).toEqual([null, null, null]);
    expect(notFinishedToConfirm(row(off10), 10, true)).toBeNull();
    // The same start, 2 up after eleven (10 to 18, then 1 and 2): seven left.
    const live: HoleResult[] = new Array<HoleResult>(18).fill(null);
    live[9] = "A";
    live[10] = "A";
    for (let hole = 12; hole <= 18; hole += 1) live[hole - 1] = "H";
    live[0] = "H";
    live[1] = "H";
    expect(live.filter((h) => h !== null)).toHaveLength(11);
    expect(notFinishedToConfirm(row(live), 10, true)).toBe(NOT_FINISHED_TO_CONFIRM_AT_THE_DESK);
  });
});

describe("the words", () => {
  it("are the ruling's, and the desk's begin with the player's", () => {
    expect(NOT_FINISHED_TO_CONFIRM).toBe("This match isn't finished yet, so there's no result to confirm.");
    expect(NOT_FINISHED_TO_CONFIRM_AT_THE_DESK).toBe(
      "This match isn't finished yet, so there's no result to confirm. If it ended early, record the concession or enter the final result first.",
    );
  });

  it("a match left out of a bulk approval is named with the first sentence", () => {
    const left = { id: "m2", is: "not-finished" as const, standing: null };
    expect(leftOutWords(left)).toBe(NOT_FINISHED_TO_CONFIRM_AT_THE_DESK);
    expect(approvedWords(1, [{ match: "Ann v Ben", left }])).toBe(
      "Approved 1 result. Not approved: Ann v Ben (this match isn't finished yet, so there's no result to confirm).",
    );
    expect(approvedWords(0, [{ match: "Ann v Ben", left }])).toBe(
      "Nothing was approved. Not approved: Ann v Ben (this match isn't finished yet, so there's no result to confirm).",
    );
  });
});

describe("a desk that had not seen the confirmation", () => {
  const names = { a: "Ann", b: "Ben" };
  const confirmed = card(...of(3, "A"), ...of(3, "H"), "H", ...of(9, "H"));
  const stands = { holes: JSON.stringify(confirmed), forfeitedBy: "", confirmedBy: "Cat" };

  it("names the confirmation only by the result it was given for", () => {
    expect(sawTheConfirmation({ card: confirmed, forfeitedBy: "" }, stands)).toBe(true);
    expect(sawTheConfirmation({ card: confirmed, forfeitedBy: "", by: "Cat" }, stands)).toBe(true);
    // The yes was for Cat's confirmation: one given since by somebody else is asked about in its turn.
    expect(sawTheConfirmation({ card: confirmed, forfeitedBy: "", by: "Dan" }, stands)).toBe(false);
    // Another card, a concession the page did not show, and a page that has shown none.
    expect(sawTheConfirmation({ card: card("B"), forfeitedBy: "" }, stands)).toBe(false);
    expect(sawTheConfirmation({ card: confirmed, forfeitedBy: "side-a" }, stands)).toBe(false);
    expect(sawTheConfirmation("none", stands)).toBe(false);
    expect(sawTheConfirmation(undefined, stands)).toBe(false);
    expect(sawTheConfirmation(null, stands)).toBe(false);
    expect(sawTheConfirmation({ card: "A", forfeitedBy: "" }, stands)).toBe(false);
  });

  it("is told who confirmed it and the result, in the ruling's words", () => {
    expect(confirmedSinceWords("Cat", "Ann won 3&2")).toBe("This match was confirmed by Cat after you opened it. The result: Ann won 3&2. Nothing was saved.");
    expect(confirmedSinceWords("", "Ann won 3&2")).toBe("This match was confirmed after you opened it. The result: Ann won 3&2. Nothing was saved.");
    expect(confirmedSinceWords("Cat", null)).toBe("This match was confirmed by Cat after you opened it. Nothing was saved.");
    expect(CHANGING_TAKES_THE_CONFIRMATION_OFF).toBe("Changing it takes the confirmation off, and the match has to be confirmed again. Change it?");
    expect(KEEP_THE_CONFIRMED_RESULT).toBe("Keep the confirmed result");
    expect(CHANGE_THE_CONFIRMED_RESULT).toBe("Change it");
  });

  it("is told each hole that differs, by its number on the card", () => {
    const entered = [...confirmed];
    entered[6] = "B";
    expect(holesChangedLines(confirmed, entered, 1, names)).toEqual(["Hole 7. Confirmed: Halved. Entered here: Ben won."]);
    expect(holesInWords(confirmed, entered, 1)).toBe("hole 7");
    // The back nine of a nine-hole round: the seventh on the card is the 16th.
    expect(holesChangedLines(confirmed.slice(0, 9), entered.slice(0, 9), 10, names)).toEqual(["Hole 16. Confirmed: Halved. Entered here: Ben won."]);
    entered[7] = "A";
    // A hole the save would CLEAR is named too. The 16th is the last one played (3&2): the 17th and 18th hold nothing on the
    // confirmed card, so blank there changes nothing and is not said.
    entered[15] = null;
    entered[17] = null;
    expect(holesChangedLines(confirmed, entered, 1, names)).toEqual([
      "Hole 7. Confirmed: Halved. Entered here: Ben won.",
      "Hole 8. Confirmed: Halved. Entered here: Ann won.",
      "Hole 16. Confirmed: Halved. Entered here: No result.",
    ]);
    expect(holesInWords(confirmed, entered, 1)).toBe("holes 7, 8 and 16");
    expect(holesInWords(confirmed, confirmed, 1)).toBe("the card");
    expect(holesChangedLines(confirmed, confirmed, 1, names)).toEqual([]);
  });

  it("over a Final result the line is the two results", () => {
    expect(resultChangedLine("Ann won 3&2", "Ben won 1 up")).toBe("Confirmed: Ann won 3&2. Entered here: Ben won 1 up.");
  });

  it("the record names the match, what changed, who changed it and who had confirmed it", () => {
    expect(confirmationOffWords({ match: "Ann v Ben", what: "hole 7", who: "Dan", by: "Cat" })).toBe(
      "Ann v Ben: hole 7 changed by Dan. The match was confirmed by Cat and has to be confirmed again.",
    );
    expect(confirmationOffWords({ match: "Ann v Ben", what: "the result", who: "Dan", by: "" })).toBe(
      "Ann v Ben: the result changed by Dan. The match was confirmed and has to be confirmed again.",
    );
  });
});

describe("every door that confirms asks the one question", () => {
  const actions = readSource("src/app/actions/tournament.ts");
  const oneAction = (name: string): string => {
    const from = actions.indexOf(`export async function ${name}(`);
    expect(from, `${name} is in actions/tournament.ts`).toBeGreaterThan(-1);
    const to = actions.indexOf("\nexport ", from + 1);
    return actions.slice(from, to === -1 ? undefined : to);
  };

  it("confirmMatch asks it on both its paths: a player signing, and the desk", () => {
    const body = oneAction("confirmMatch");
    expect(body.match(/notFinishedToConfirm\(/g) ?? []).toHaveLength(2);
    expect(body).toMatch(/notFinishedToConfirm\([^;]*, false\)/);
    expect(body).toMatch(/notFinishedToConfirm\([^;]*, true\)/);
  });

  it("confirmMatches approves only the ones that are over, and the rest are named", () => {
    expect(oneAction("confirmMatches")).toMatch(/notFinishedToConfirm\(/);
    expect(readSource("src/lib/services/match-started-from.ts")).toMatch(/is: "not-finished"/);
  });

  it("the round code's own door still refuses a match that is not over", () => {
    const play = readSource("src/app/actions/play.ts");
    const from = play.indexOf("export async function confirmPlayMatch(");
    expect(from).toBeGreaterThan(-1);
    expect(play.slice(from, play.indexOf("\nexport ", from + 1))).toMatch(/matchIsOver\(|storedMatchIsOver\(|matchIsDone\(|notFinishedToConfirm\(/);
  });

  it("Score entry says which confirmation it has shown with every save of holes and of a Final result", () => {
    const screen = readSource("src/components/ScoreEntryClient.tsx");
    expect(screen).toMatch(/saveMatchHoles\([^;]*, order, says\)/);
    expect(screen).toMatch(/applyMatchResult\([^;]*, order, says\)/);
  });
});
