import { describe, expect, it } from "vitest";
import { marginToHoles } from "@/lib/domain/match";
import { MATCH_CHANGED_ELSEWHERE } from "@/lib/domain/pending-card";
import { NO_NINES, readResultOnly, resultOnlyColumn, workedFromCardsColumn, type ResultOnly } from "@/lib/domain/result-only";
import { asTheClubHadIt, refusedOver, resultOver } from "@/lib/domain/result-over-holes";
import type { HoleResult } from "@/lib/domain/types";

/**
 * A RESULT NOBODY PRESSED IS NEVER WRITTEN OVER A BLANK MATCH (24 Dec 2026). The one rule, asked by itself.
 *
 * A phone that still draws a result sends it again by itself when a hole is tapped on and off. Where the desk has cleared the match
 * since, that put the old result back, and nobody had pressed Save result. Worked from the Golf Product Lead's ruling, never from
 * the rule's own lines: a Clear is the Committee's act on its own record, and only a person who enters a result may end it.
 *
 * Six holes. "2&1" is two up with one to play, so five holes were played: two won and three halved, and the sixth is blank.
 * The phone and the three doors are in `a-cleared-result-on-the-phone.test.tsx` and `a-cleared-result-stays-cleared.audit.test.ts`.
 */
const SIX = 6;
const n = null;
const BLANK: HoleResult[] = [n, n, n, n, n, n];
/** The one hole this phone tapped over the result, and took off again. */
const THIRD: HoleResult[] = [n, n, "A", n, n, n];
const R = marginToHoles("A", "2&1", SIX);
const MARK = resultOnlyColumn(R, NO_NINES);

/** The Golf Product Lead's words, copied from the ruling. */
const TAKEN_OFF = "Not saved. The result shown here has been taken off the match since. Reload to see it. If the match has been played, enter the result again.";

type Asked = { holds: HoleResult[]; from: HoleResult[][] | undefined; pressed: boolean; concession?: boolean };
/** The club holds `holds`, and "Ann won 2&1" comes in. A Clear leaves the old mark in its column, so it is left here too. */
const ask = ({ holds, from, pressed, concession = false }: Asked) => {
  const asked = {
    row: { holes: JSON.stringify(holds), resultOnly: MARK },
    total: SIX,
    writing: { holes: R, resultOnly: MARK },
    startedFrom: from as unknown,
    undoesConcession: concession,
    pressed,
  };
  return resultOver(asked);
};

it("CONTROL: 2&1 over six holes is two won, three halved and one not played", () => {
  const count = (v: HoleResult) => R.filter((h) => h === v).length;
  expect({ holes: R.length, won: count("A"), halved: count("H"), blank: count(n), lost: count("B") }).toEqual({ holes: 6, won: 2, halved: 3, blank: 1, lost: 0 });
});

describe("the club holds a blank match", () => {
  it.each([
    { what: "the result alone", from: [R] },
    { what: "the result, and the hole tapped over it", from: [R, THIRD] },
  ])("U1: the phone sends the old result by itself, started from $what: not written, and the blank match comes back", ({ from }) => {
    expect(ask({ holds: BLANK, from, pressed: false }), "the result the desk cleared was put back by a phone, and nobody pressed Save result").toEqual({ holes: BLANK, result: false });
  });

  it("U2: a person presses Save result with the same 2&1: written", () => {
    expect(ask({ holds: BLANK, from: [R], pressed: true }), "a person entered the result again after a Clear and it was not taken").toBe("write");
  });

  it("U5: a page that does not say what it had read: written, as before", () => {
    expect(ask({ holds: BLANK, from: undefined, pressed: false }), "a page from before this change can no longer save a result").toBe("write");
  });

  it("the match was given up since the Clear: the phone's own send does not take the concession off", () => {
    expect(ask({ holds: BLANK, from: [R], pressed: false, concession: true }), "a concession the desk recorded was wiped by a phone, and nobody pressed Save result").toEqual({ holes: BLANK, result: false });
  });
});

describe("the club holds a match that is not blank", () => {
  it("U3: only the hole this phone tapped is there, and it was taken off again: the result goes back", () => {
    expect(ask({ holds: THIRD, from: [R, THIRD], pressed: false }), "a hole tapped by mistake and taken off again cost the match its result").toBe("write");
  });

  it("U4: the result is there already: nothing to write", () => {
    expect(ask({ holds: R, from: [R], pressed: false }), "the club held this very result and was going to write it again").toBe("already");
  });

  it("the same 2&1 is there with nines somebody has given it since: put back by itself it writes nothing and they are named; pressed, it is written", () => {
    const given: ResultOnly = { front: "A", back: "H" };
    const again = (pressed: boolean) =>
      resultOver({ row: { holes: JSON.stringify(R), resultOnly: resultOnlyColumn(R, given) }, total: SIX, writing: { holes: R, resultOnly: MARK }, startedFrom: [R], pressed });
    expect(again(false), "the nines the desk gave were taken off by a phone, and nobody pressed Save result").toEqual({ holes: R, result: true, nines: given });
    expect(again(true), "CONTROL: a person may give the match other nines, or none").toBe("write");
  });

  it("somebody else's hole is there: theirs stands, pressed or not", () => {
    const theirs: HoleResult[] = [n, "B", n, n, n, n];
    for (const pressed of [false, true]) {
      expect(ask({ holds: theirs, from: [R, THIRD], pressed }), "a hole another phone entered after the Clear was written over unasked").toEqual({ holes: theirs, result: false });
    }
  });
});

/**
 * WHICH NINES GO BACK WITH IT (F1, 26 Dec 2026). The desk gave the 2&1 other nines, and a hole tapped over it took the result and those
 * nines off. The row's mark is as the desk left it. The phone puts back the 2&1 it knew, with the nines it knew.
 */
describe("the nines of a result put back over the hole that took it off", () => {
  const OLD: ResultOnly = { front: "H", back: "A" };
  const DESKS: ResultOnly = { front: "A", back: "H" };
  const writing = { holes: R, resultOnly: resultOnlyColumn(R, OLD) };
  const goesIn = (mark: string, pressed = false) => {
    const put = asTheClubHadIt({ resultOnly: mark }, writing, pressed);
    expect(put.holes, "the result itself is never another").toEqual(R);
    return readResultOnly(put);
  };

  it("nobody pressed it: the desk's nines go back, a nine the desk left waiting among them", () => {
    expect(goesIn(resultOnlyColumn(R, DESKS)), "the nines the desk gave were lost to a phone, and nobody pressed Save result").toEqual(DESKS);
    expect(goesIn(resultOnlyColumn(R, { front: "A", back: n })), "nor is the one still waiting filled in with the phone's").toEqual({ front: "A", back: n });
  });

  it("CONTROL: a person pressed Save result: the nines they gave", () => {
    expect(goesIn(resultOnlyColumn(R, DESKS), true)).toEqual(OLD);
  });

  it("CONTROL: the row says nothing of this result: the phone's own, for there are no others", () => {
    const other = marginToHoles("B", "2&1", SIX);
    for (const mark of [resultOnlyColumn(other, DESKS), workedFromCardsColumn(R), "", "not a mark"]) expect(goesIn(mark), mark).toEqual(OLD);
  });
});

// The same sentence where nothing of hers was refused, without "Not saved.", is read off the screen that says it: `a-cleared-result-on-the-phone.test.tsx`.
describe("U6: what the person is told", () => {
  it("the match is blank: the result was taken off, and what to do", () => {
    const blank = { holes: BLANK, result: false };
    expect(refusedOver(blank), "the person is not told that the result was taken off the match").toMatchObject({ ok: false, error: TAKEN_OFF, changed: blank });
  });

  it("a hole is there: the match was changed elsewhere, as before", () => {
    const one = { holes: THIRD, result: false };
    expect(refusedOver(one), "a match with a hole on it was called blank").toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE, changed: one });
  });
});
