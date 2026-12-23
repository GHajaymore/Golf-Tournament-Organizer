import { describe, expect, it } from "vitest";
import { judgePress, seenAfter, SEEN_MOST, type SeenFact } from "@/lib/domain/seen-figure";
import { pressAsSeen, sawOf, seenOf } from "@/lib/services/seen-press";

/**
 * AFTER A LOST ANSWER A PRESS HAS SEEN WHAT IT SENT, AND THE CLUB HOLDING ANY FIGURE SEEN IS "SEEN" (the Golf Product Lead's ruling
 * of 23 Dec 2026, R1 to R4, rows RL-11, RL-13 and the CONTROL; the Principal Engineer's design for #1895, sections 1 and 2). Hard
 * cases by the Test Engineer, written before the build, from the ruling's own table, never from the code.
 *
 * The example: the club held 44 places; 48 was sent and its answer lost; 50 is sent now. The press has seen 48 and 44 (R1). The
 * club holding either is the person's own figure, so the 50 is written (R2); holding 46 (another screen), it is refused, naming 46;
 * holding 50 already, nothing is written (rule 4). With no lost answer the press has seen ONE figure, exactly as before (CONTROL).
 *
 * The days are one decision (rule 5, R4): seen whole, never the first day of one pair and the last day of another.
 *
 * None of this compiles until the build: `seenAfter`, `SEEN_MOST` and `seenOf` do not exist on c2c9699e6, and `judgePress` reads one
 * record only.
 */

const PLACES: readonly SeenFact[] = [{ name: "capacity", parts: ["capacity"], decides: true }];
const DAYS: readonly SeenFact[] = [{ name: "days", parts: ["startOn", "endOn"], decides: true }];
const FORMAT: readonly SeenFact[] = [{ name: "format", parts: ["format"], decides: true }];
/** A plain text fact (rule 3): the figure typed is written, whatever was seen. */
const NOTE: readonly SeenFact[] = [{ name: "note", parts: ["note"], decides: false }];
const days = (startOn: string, endOn: string) => ({ startOn, endOn });
const JAN_2_3 = days("2099-01-02", "2099-01-03");
const JAN_9_10 = days("2099-01-09", "2099-01-10");
const JAN_16_17 = days("2099-01-16", "2099-01-17");
const JAN_2_10 = days("2099-01-02", "2099-01-10");

describe("judgePress: a press that has seen more than one figure (R2, RL-13)", () => {
  const SAW_48_44 = [{ capacity: 48 }, { capacity: 44 }];

  for (const [now, expected] of [
    [44, { ok: true, write: ["capacity"], kept: [] }],
    [48, { ok: true, write: ["capacity"], kept: [] }],
    [46, { ok: false, fact: "capacity", changed: { capacity: 46 } }],
    [50, { ok: true, write: [], kept: [] }],
  ] as const) {
    it(`RL-13 sent 50, seen 48 and 44, the club holds ${now}`, () => {
      expect(judgePress(PLACES, { capacity: now }, { capacity: 50 }, SAW_48_44)).toEqual(expected);
    });
  }

  it("CONTROL no lost answer: seen 44, sent 50, the club holds 46: refused naming 46; as a record or as a list of one, the same", () => {
    const refused = { ok: false, fact: "capacity", changed: { capacity: 46 } };
    expect(judgePress(PLACES, { capacity: 46 }, { capacity: 50 }, { capacity: 44 })).toEqual(refused);
    expect(judgePress(PLACES, { capacity: 46 }, { capacity: 50 }, [{ capacity: 44 }])).toEqual(refused);
    expect(judgePress(PLACES, { capacity: 44 }, { capacity: 50 }, { capacity: 44 })).toEqual({ ok: true, write: ["capacity"], kept: [] });
  });

  it("a press that says nothing of what it saw is written, as every press was before (seventy older tests call the doors so)", () => {
    expect(judgePress(PLACES, { capacity: 46 }, { capacity: 50 }, undefined)).toEqual({ ok: true, write: ["capacity"], kept: [] });
  });

  it("a figure typed as text is the figure: \"48\" seen is 48 held", () => {
    expect(judgePress(PLACES, { capacity: 48 }, { capacity: 50 }, [{ capacity: "50" }, { capacity: " 48 " }])).toEqual({ ok: true, write: ["capacity"], kept: [] });
  });

  it("a plain text fact is written as typed, whatever was seen (rule 3)", () => {
    expect(judgePress(NOTE, { note: "zz-other" }, { note: "zz-mine" }, [{ note: "zz-a" }, { note: "zz-b" }])).toEqual({ ok: true, write: ["note"], kept: [] });
  });

  it("a fact NOT sent is said to be kept only when the club holds none of the figures seen", () => {
    const saw = [{ format: "match" }, { format: "stroke" }];
    expect(judgePress(FORMAT, { format: "stroke" }, {}, saw), "the person's own lost figure is said to be another screen's, kept").toEqual({ ok: true, write: [], kept: [] });
    expect(judgePress(FORMAT, { format: "match" }, {}, saw)).toEqual({ ok: true, write: [], kept: [] });
    expect(judgePress(FORMAT, { format: "foursomes" }, {}, saw), "another screen's figure is not said to be kept").toEqual({ ok: true, write: [], kept: ["format"] });
  });
});

describe("judgePress: the days are seen whole (R4, RL-11)", () => {
  // Saw 2-3 Jan; 9-10 Jan sent and its answer lost; now 16-17 Jan.
  const SAW = [JAN_9_10, JAN_2_3];

  for (const [named, now] of [
    ["2-3 Jan (the lost days never reached the club)", JAN_2_3],
    ["9-10 Jan (the lost days were stored)", JAN_9_10],
  ] as const) {
    it(`RL-11 16-17 Jan sent; the club holds ${named}: written`, () => {
      expect(judgePress(DAYS, now, JAN_16_17, SAW)).toEqual({ ok: true, write: ["startOn", "endOn"], kept: [] });
    });
  }

  it("RL-11 the club holds 2-10 Jan, the first day of one pair seen and the last of the other: refused, naming those days", () => {
    expect(judgePress(DAYS, JAN_2_10, JAN_16_17, SAW), "the days were matched part by part, one from each pair seen").toEqual({ ok: false, fact: "days", changed: JAN_2_10 });
  });

  it("a later record that lacks a part the newest names is no candidate: 2 Jan alone is not the days 2-3 Jan", () => {
    expect(judgePress(DAYS, JAN_2_3, JAN_16_17, [JAN_9_10, { startOn: "2099-01-02" }])).toEqual({ ok: false, fact: "days", changed: JAN_2_3 });
  });
});

describe("seenAfter: what the next press of a fact has seen, after each answer (R1 to R3)", () => {
  it("a yes: nothing is carried; the next change begins over what the box shows", () => {
    expect(seenAfter([48, 44], 50, "yes")).toBeUndefined();
  });

  it("a refusal that names the figure held: that figure alone (N6)", () => {
    expect(seenAfter([48, 44], 50, "changed", 46)).toEqual([46]);
  });

  it("a refusal by rule 2 that names no figure: the list as it was", () => {
    expect(seenAfter([48, 44], 50, "changed")).toEqual([48, 44]);
  });

  it("no (a lock, out of range, a page out of date, never left the phone): the list as it was, neither cleared nor added to", () => {
    expect(seenAfter([48, 44], 50, "no")).toEqual([48, 44]);
    expect(seenAfter([44], 48, "no")).toEqual([44]);
  });

  it("a lost answer: the figure sent goes first, the figure last known stays", () => {
    expect(seenAfter([44], 48, "lost")).toEqual([48, 44]);
    expect(seenAfter([48, 44], 50, "lost")).toEqual([50, 48, 44]);
  });

  it("a figure already in the list is not listed twice, compared as it is written out", () => {
    expect(seenAfter([48, 44], 48, "lost")).toEqual([48, 44]);
    expect(seenAfter([44], 44, "lost")).toEqual([44]);
    expect(seenAfter([JAN_9_10, JAN_2_3], days("2099-01-09", "2099-01-10"), "lost")).toEqual([JAN_9_10, JAN_2_3]);
    const back = seenAfter([48, 44], 44, "lost") ?? [];
    expect(back, "the 44 sent again over its own lost 48 is listed twice, or one of the two is gone").toHaveLength(2);
    expect([...back].sort()).toEqual([44, 48]);
  });

  it(`at most ${SEEN_MOST}: the newest kept, and ALWAYS the figure last known (on one bar, the one the club holds)`, () => {
    expect(SEEN_MOST, "the cap the design sets").toBe(8);
    const full = [7, 6, 5, 4, 3, 2, 1, 0]; // 0 is the figure last known
    expect(seenAfter(full, 8, "lost")).toEqual([8, 7, 6, 5, 4, 3, 2, 0]);
  });
});

describe("seenOf: what a press says it saw, read at the door's boundary (a public endpoint: the shape is checked)", () => {
  it("a plain record is a list of one; `sawOf` is its head, unchanged for every sentence that reads it", () => {
    expect(seenOf({ capacity: 50, saw: { capacity: 44 } })).toEqual([{ capacity: 44 }]);
    expect(sawOf({ capacity: 50, saw: { capacity: 44 } })).toEqual({ capacity: 44 });
    expect(sawOf({ capacity: 50, saw: [{ capacity: 48 }, { capacity: 44 }] }), "the sentence builders read another record than the newest").toEqual({ capacity: 48 });
  });

  it("a list, newest first, is read as sent", () => {
    expect(seenOf({ saw: [{ capacity: 48 }, { capacity: 44 }] })).toEqual([{ capacity: 48 }, { capacity: 44 }]);
  });

  it(`a list longer than ${SEEN_MOST}: only the first ${SEEN_MOST} are read`, () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ capacity: i }));
    expect(seenOf({ saw: many })).toEqual(many.slice(0, SEEN_MOST));
  });

  it("a later record that is not a record, or does not fit, is dropped: it can only refuse more, never write more", () => {
    const tooLong = { capacity: "9".repeat(2001) };
    expect(seenOf({ saw: [{ capacity: 50 }, "44", null, tooLong, { capacity: 44 }] })).toEqual([{ capacity: 50 }, { capacity: 44 }]);
  });

  it("a newest record that is not a record, or does not fit, is a press that says nothing; so is an empty list", () => {
    expect(seenOf({ saw: ["48", { capacity: 44 }] })).toBeUndefined();
    expect(seenOf({ saw: [{ capacity: "9".repeat(2001) }, { capacity: 44 }] })).toBeUndefined();
    expect(seenOf({ saw: [] })).toBeUndefined();
    expect(seenOf({ capacity: 50 })).toBeUndefined();
  });

  it("RL-1 at the door: 48 lost, 50 sent having seen 48 and 44: written over a held 44, refused over another screen's 46", () => {
    const press = { capacity: 50, saw: [{ capacity: 48 }, { capacity: 44 }] };
    expect(pressAsSeen(PLACES, { capacity: 44 }, press), "the door read only the newest record").toEqual({ ok: true, whole: { capacity: 50 }, write: ["capacity"], guard: { capacity: 44 }, kept: [] });
    expect(pressAsSeen(PLACES, { capacity: 46 }, press)).toEqual({ ok: false, fact: "capacity", changed: { capacity: 46 } });
  });
});
