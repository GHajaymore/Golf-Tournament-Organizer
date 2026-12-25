import { describe, expect, it } from "vitest";
import { basisFor, givesStrokes, isStablefordFormat, weekBasis } from "../week-basis";
import { carriedForm, formatFitsRound } from "../round-choices";
import { readSource } from "../../__tests__/source";
import { tournamentTerms } from "../../rules";

/**
 * STABLEFORD IS PLAYED OFF HANDICAP (Ajay, 2026-09-28: "go with what other
 * professional clubs would do").
 *
 * Clubs play Stableford off handicap; a scratch competition is stroke play. The
 * points engine always allocated strokes on a Stableford round, so a stored
 * "gross" was a label that lied (report decision 9). No result changes.
 */
describe("the basis a round is stored with", () => {
  it("is always net for Stableford and Modified Stableford, whatever is asked", () => {
    for (const f of ["Stableford", "Modified Stableford"]) {
      expect(isStablefordFormat(f), f).toBe(true);
      for (const asked of ["gross", "net", "both", "", "nonsense"]) expect(basisFor(f, asked), `${f}/${asked}`).toBe("net");
    }
  });

  it("CONTROL: every other format keeps what it asks for, and falls back to gross", () => {
    expect(basisFor("Stroke Play", "gross")).toBe("gross");
    expect(basisFor("Stroke Play", "both")).toBe("both");
    expect(basisFor("Match Play", "net")).toBe("net");
    expect(basisFor("Stroke Play", "nonsense")).toBe("gross");
    expect(isStablefordFormat("Stroke Play")).toBe(false);
  });

  it("never writes a points UNIT into the allocation field of a round that is not Stableford (QA SHOULD 1, 9 Dec 2026)", () => {
    // A Stroke Play round stored "stableford" was a points round to the boards and a Stroke Play round
    // to the handicap record. The one writer no longer makes one: Stableford is off handicap, so net.
    for (const f of ["Stroke Play", "Match Play", "Four-Ball", "", null]) {
      for (const asked of ["stableford", " Stableford ", "modified-stableford"]) expect(basisFor(f, asked), `${f}/${asked}`).toBe("net");
    }
  });

  it("a legacy Stroke Play round on points is CARRIED as the Stableford round the boards scored (#1665 MUST-FIX)", () => {
    // Both spellings: the boards choose the table from the format, and Stroke Play's is standard.
    for (const legacy of ["stableford", "modified-stableford"]) {
      const carried = carriedForm("Stroke Play Round", "Stroke Play", legacy);
      expect(carried, legacy).toEqual({ format: "Stableford", scoringBasis: "net" });
      expect(weekBasis(carried.scoringBasis, carried.format)).toBe(weekBasis(legacy, "Stroke Play"));
    }
    // CONTROLS: every other round is exactly `basisFor`, its format untouched.
    for (const [format, basis] of [["Stroke Play", "net"], ["Stroke Play", "gross"], ["Stroke Play", "both"], ["Stableford", "gross"], ["Modified Stableford", "net"], ["Match Play", "stableford"]]) {
      expect(carriedForm("Stroke Play Round", format, basis), `${format}/${basis}`).toEqual({ format, scoringBasis: basisFor(format, basis) });
    }
    // A round whose type cannot be played as Stableford keeps its format (a bracket is head to head).
    expect(formatFitsRound("Bracket Stage", "Stableford"), "CONTROL: a bracket is not played as Stableford").toBe(false);
    expect(carriedForm("Bracket Stage", "Stroke Play", "stableford")).toEqual({ format: "Stroke Play", scoringBasis: "net" });
  });

  it("a SIDE'S round on points is carried on points: no Stableford format exists for a side (PE review of #1756, M1)", () => {
    for (const f of ["Four-Ball", "Best Ball", "Scramble"]) {
      for (const unit of ["stableford", "modified-stableford"]) {
        const carried = carriedForm("Stroke Play Round", f, unit);
        expect(weekBasis(carried.scoringBasis, carried.format), `${f}/${unit}`).toBe("stableford");
        expect(carried.format).toBe(f);
      }
    }
    for (const b of ["net", "gross", "both"]) expect(carriedForm("Stroke Play Round", "Four-Ball", b)).toEqual({ format: "Four-Ball", scoringBasis: b });
  });
});

describe("a Stableford round stored 'gross' before this is told the truth", () => {
  // No stored row is rewritten, so the member's rules sheet must not print
  // "Stableford (gross)" over a round that was always scored off handicap.
  const terms = (format: string, scoringBasis: string) =>
    tournamentTerms({
      format, type: "Stroke Play Round", holes: 18, scoringBasis, handicapAllowance: 0, countBest: 0,
      tiebreakers: [], cutAfter: null,
      carryAfter: null, nine: "full", matchTie: [], cupHolder: "", netCountback: "fractions",
      countbackRounds: "one round",
    }).find((t) => t.label === "Scoring")?.value;

  it("reads 'Stableford (net)'", () => {
    expect(terms("Stableford", "gross")).toBe("Stableford (net)");
    expect(terms("Modified Stableford", "gross")).toBe("Stableford (net)");
  });

  /** So its card needs a stroke index (24 Dec 2026). A row that says nothing is read as net, which `basisFor` would write as gross. */
  it("gives strokes; so does a medal that says nothing; a gross medal does not", () => {
    for (const format of ["Stableford", "Modified Stableford"]) for (const stored of ["gross", "net", ""]) expect(givesStrokes(stored, format), `${format}, ${stored}`).toBe(true);
    for (const stored of ["net", "both", "stableford", "", null]) expect(givesStrokes(stored, "Stroke Play"), String(stored)).toBe(true);
    expect(givesStrokes("gross", "Stroke Play")).toBe(false);
  });

  it("CONTROL: a gross stroke round still reads Gross", () => {
    expect(terms("Stroke Play", "gross")).toBe("Gross");
  });
});

describe("every writer of a round's basis goes through basisFor", () => {
  // A writer that bypasses it can store "gross" on a Stableford round again —
  // the defect, one door along. Each file that creates or updates a Stage's
  // basis is named, and must not write it raw.
  const WRITERS = [
    "src/app/actions/tournament.ts",
    "src/app/actions/setup-suggest.ts",
    "src/app/actions/match-setup.ts",
  ];
  for (const file of WRITERS) {
    it(file, () => {
      const src = readSource(file);
      const writes = src.match(/scoringBasis:\s*[^,\n}]+/g) ?? [];
      const raw = writes.filter((w) => !/basisFor\(|^scoringBasis:\s*value$|^scoringBasis:\s*true$/.test(w.trim()));
      expect(raw, `${file} writes a basis without basisFor`).toEqual([]);
      // `...carriedForm(` writes format and basis together, through `basisFor` (held below).
      const carried = src.match(/\.\.\.carriedForm\(/g) ?? [];
      expect(writes.length + carried.length, `${file} writes no basis at all — is the sweep reading it?`).toBeGreaterThan(0);
    });
  }

  it("carriedForm, which three writers spread, answers every basis through basisFor", () => {
    const src = readSource("src/lib/domain/round-choices.ts");
    const body = src.slice(src.indexOf("export function carriedForm"));
    const returns = body.slice(0, body.indexOf("\n}")).match(/return\s*\{[^}]*\}/g) ?? [];
    expect(returns.length, "CONTROL: the sweep sees carriedForm's returns").toBeGreaterThan(1);
    // One exception, named: a SIDE's round on points, which has no Stableford format to be carried as.
    const raw = returns.filter((r) => !/scoringBasis:\s*basisFor\(/.test(r));
    expect(raw, "a carriedForm return writes the basis raw").toEqual(['return { format, scoringBasis: "stableford" }']);
    expect(body).toContain("if (onPoints && needsTeams(format)) return");
  });
});
