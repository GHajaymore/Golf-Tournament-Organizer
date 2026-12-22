import { describe, expect, it } from "vitest";
import { at, line, person, rows, whoIs, type Answer } from "./import-asks";

/**
 * PART A OF THE MEMBER IMPORT THAT ASKS: ONE ROW AND ONE MEMBER OF THE NAME, EVERY COMBINATION (22 Dec 2026).
 *
 * The product ruling's table 4b, typed here as its 27 words, with the two rows changed by the later ruling (row 20 is
 * always asked; row 22 is asked when the handicap moves by more than 5.0). The code holds five sentences instead; neither
 * is made from the other.
 *
 * "Silent" is any of three things: blank on our side, blank in the file, blank on both. Which of them never changes WHO it
 * is (only what is written), so each column takes five states (same, different, and the three silent ones): 125 cases,
 * each with the member active and inactive and a move of none, exactly 5.0 and 5.1. 750 in all, one `it`, the first ten
 * failures printed.
 */

/** Row 1 is (same, same, same), in the order email, member number, handicap ID; S same, _ silent, D different. */
const RULED = [
  /*  1 SSS */ "SAME",
  /*  2 SS_ */ "SAME",
  /*  3 SSD */ "SAME said, or ASK",
  /*  4 S_S */ "SAME",
  /*  5 S__ */ "SAME",
  /*  6 S_D */ "SAME said, or ASK",
  /*  7 SDS */ "SAME said",
  /*  8 SD_ */ "SAME said, or ASK",
  /*  9 SDD */ "ASK",
  /* 10 _SS */ "SAME",
  /* 11 _S_ */ "SAME",
  /* 12 _SD */ "ASK, list",
  /* 13 __S */ "SAME",
  /* 14 ___ */ "SAME by name alone",
  /* 15 __D */ "ASK, list",
  /* 16 _DS */ "SAME said",
  /* 17 _D_ */ "ASK, list",
  /* 18 _DD */ "ASK, list",
  /* 19 DSS */ "SAME said",
  /* 20 DS_ */ "ASK",
  /* 21 DSD */ "NEW said",
  /* 22 D_S */ "SAME said, or ASK",
  /* 23 D__ */ "ASK",
  /* 24 D_D */ "NEW said",
  /* 25 DDS */ "ASK",
  /* 26 DD_ */ "NEW said",
  /* 27 DDD */ "NEW said",
] as const;

type State = "same" | "different" | "ours blank" | "file blank" | "both blank";
const STATES: readonly State[] = ["same", "different", "ours blank", "file blank", "both blank"];
const category = (s: State) => (s === "same" ? 0 : s === "different" ? 2 : 1);

/** The two values of each column: ours, and the file's when it differs. */
const VALUES = {
  email: [at("tom"), at("tom-new")],
  memberNumber: ["101", "205"],
  ghin: ["7001", "7002"],
} as const;

function cell(column: keyof typeof VALUES, s: State): { ours: string; file: string } {
  const [a, b] = VALUES[column];
  if (s === "same") return { ours: a, file: a };
  if (s === "different") return { ours: a, file: b };
  if (s === "ours blank") return { ours: "", file: a };
  if (s === "file blank") return { ours: a, file: "" };
  return { ours: "", file: "" };
}

const MOVES = [
  { what: "no move", figure: 12.4 },
  { what: "a move of exactly 5.0", figure: 17.4 },
  { what: "a move of 5.1", figure: 17.5 },
] as const;

interface Want {
  is: "member" | "new" | "ask" | "unchanged";
  inList?: boolean;
  /** Something must be said. */
  said?: boolean;
  /** Nothing at all may be said: the row is what the club holds. */
  quiet?: boolean;
}

/** The ruling, applied by hand: active as table 4b; inactive as the paragraph under it. */
function wanted(n: number, inactive: boolean, far: boolean, fills: boolean, exact: boolean): Want {
  const word: string = RULED[n - 1];
  const orAsk = word.includes("or ASK") && far;
  if (inactive) {
    if (n === 14) return { is: "unchanged" };
    if ([15, 17, 18, 23].includes(n)) return { is: "new" };
    if ([9, 12, 20, 25].includes(n) || orAsk) return { is: "ask", inList: false };
    if (word.startsWith("NEW")) return { is: "new" };
    return { is: "member", said: !exact };
  }
  if (orAsk) return { is: "ask", inList: false };
  if (word === "ASK, list") return { is: "ask", inList: !far };
  if (word === "ASK") return { is: "ask", inList: false };
  if (word.startsWith("NEW")) return { is: "new" };
  return { is: "member", said: word.includes("said") || far || fills, quiet: exact };
}

function differences(got: Answer, want: Want): string[] {
  const out: string[] = [];
  if (got.is !== want.is) return [`is ${got.is === "other" ? `"${got.was}"` : got.is}, not ${want.is}`];
  if (got.is === "member" && got.id !== "tom") out.push(`member ${got.id}, not tom`);
  if (got.is === "unchanged" && got.id !== "tom") out.push(`unchanged ${got.id}, not tom`);
  if (got.is === "ask") {
    if (want.inList !== undefined && got.inList !== want.inList) out.push(want.inList ? "asked by itself, not in the list question" : "in the list question");
    if (!got.couldBe.some((c) => typeof c === "object" && "member" in c && c.member === "tom")) out.push("the member is not among the choices");
  }
  if (got.is === "new" && !got.beside.includes("tom")) out.push("added without naming the member it stands beside");
  if (got.is === "member" && want.said && got.said === 0) out.push("saved and nothing said");
  if (got.is === "member" && want.quiet && got.said > 0) out.push("a row the club already holds says something");
  return out;
}

describe("part a: one row and one member of the name, every combination of the table", () => {
  it("each of the 750 is answered as the ruling's table says", () => {
    const failures: string[] = [];
    let count = 0;
    for (const e of STATES) {
      for (const nu of STATES) {
        for (const id of STATES) {
          const n = 1 + category(e) * 9 + category(nu) * 3 + category(id);
          const [ce, cn, ci] = [cell("email", e), cell("memberNumber", nu), cell("ghin", id)];
          const fills = [e, nu, id].includes("ours blank");
          for (const inactive of [false, true]) {
            for (const move of MOVES) {
              count += 1;
              const far = move.figure > 17.45;
              const exact = !fills && ![e, nu, id].includes("different") && move.figure === 12.4;
              const member = person("tom", `${ce.ours || "-"},${cn.ours || "-"},${ci.ours || "-"}`, 12.4, { active: !inactive });
              const row = rows(line(`${ce.file || "-"},${cn.file || "-"},${ci.file || "-"}`, move.figure));
              const [got] = whoIs(row, [member]);
              const want = wanted(n, inactive, far, fills, exact);
              const wrong = differences(got, want);
              if (wrong.length) {
                failures.push(
                  `row ${n} (${RULED[n - 1]}): email ${e}, number ${nu}, ID ${id}, ${inactive ? "inactive" : "active"}, ${move.what}: ${wrong.join("; ")}`,
                );
              }
            }
          }
        }
      }
    }
    expect(count, "CONTROL: the combinations are not all here").toBe(750);
    expect(failures.slice(0, 10), `${failures.length} of 750 are not as ruled`).toEqual([]);
  });
});
