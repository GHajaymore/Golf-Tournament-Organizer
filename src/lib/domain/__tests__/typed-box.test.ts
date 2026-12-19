import { describe, expect, it } from "vitest";
import { answeredNo, answeredYes, answerLost, boxKnown, boxLeft, boxOwes, boxPutBack, boxShows, boxUnsure, NOTHING_SENT, notSavedWords, rowGone, screenIsUp, withoutWords, type TypedBox } from "../typed-box";

/**
 * A BOX SHOWS WHAT IS STORED, OR ITS ROW SAYS IT IS NOT SAVED: every order of the things that can happen to one row, six deep.
 *
 * The world beside the rule is written here by another route: a club that holds one figure and changes it only when a save
 * reaches it; a screen that says what the club held when that screen was made, and goes up later; two boxes for the one row (the
 * phone's and the desk's). After each event the two are compared. No case is picked by hand, so none is forgotten.
 */
interface World {
  row: TypedBox<number>;
  /** Every save sent and not answered, the oldest first. The world's own count, not the rule's. */
  sent: readonly number[];
  /** What the club holds. The rule is never shown it. */
  club: number;
  /** What the screen that is up says is stored, and what the one on its way says. */
  screen: number;
  coming: number | null;
  /** The figure last answered no or lost, until it is answered yes or the box is left again: the person is owed the words. */
  owed: number | null;
  /** Both boxes of the row, and which one is being used. */
  boxes: readonly [number, number];
  used: 0 | 1;
  others: number;
}
const OPENED: World = { row: NOTHING_SENT, sent: [], club: 50, screen: 50, coming: null, owed: null, boxes: [50, 50], used: 0, others: 100 };

/** A draw of the screen: what the hook's layout effect does. */
const drawn = (w: World): World => {
  const row = screenIsUp(w.row, w.screen);
  const shows = boxShows(row, w.screen);
  return { ...w, row, boxes: [shows, shows] };
};
/** The box in use is left with `typed` in it. It keeps what was typed, so a rule that shows anything else is seen as two boxes that differ. */
const leaveWith = (w: World, typed: number): World => {
  const left = boxLeft(w.row, typed, w.screen);
  const next = drawn({ ...w, owed: null, row: left.box, sent: left.send ? [...w.sent, typed] : w.sent });
  return { ...next, boxes: w.used === 0 ? [typed, next.boxes[1]] : [next.boxes[0], typed] };
};
const waits = (w: World) => w.sent.length > 0;
/** The oldest save is answered: what the rule then knows, and what the club holds if it was stored. */
const answered = (w: World, row: TypedBox<number>, storedIt: boolean): World => drawn({ ...w, row, sent: w.sent.slice(1), club: storedIt ? w.sent[0] : w.club, owed: w.sent[0] });

/** Each thing that can happen. Null: it cannot happen now. */
const EVENTS: Record<string, (w: World) => World | null> = {
  "types 50 and leaves": (w) => leaveWith(w, 50),
  "types 60 and leaves": (w) => leaveWith(w, 60),
  "leaves it as it is": (w) => leaveWith(w, w.boxes[w.used]),
  "types what it does not take": (w) => drawn({ ...w, owed: null, row: boxPutBack(w.row, w.screen).box }),
  "the answer is yes": (w) => (waits(w) ? { ...answered(w, answeredYes(w.row, w.screen), true), coming: w.sent[0], owed: null } : null),
  "the answer is no": (w) => (waits(w) ? answered(w, answeredNo(w.row, "no"), false) : null),
  "the answer is lost, and it was stored": (w) => (waits(w) ? answered(w, answerLost(w.row, "lost"), true) : null),
  "the answer is lost, and it was not stored": (w) => (waits(w) ? answered(w, answerLost(w.row, "lost"), false) : null),
  "another row is answered": (w) => ({ ...w, coming: w.club }),
  "the screen on its way goes up": (w) => (w.coming === null ? null : drawn({ ...w, screen: w.coming, coming: null })),
  "somebody else changes it, and the screen shows it": (w) => drawn({ ...w, club: w.others + 1, screen: w.others + 1, others: w.others + 1, coming: null }),
  "the phone is turned": (w) => ({ ...w, used: w.used === 0 ? 1 : 0 }),
};

/** What is wrong with the world, or null. */
function wrong(w: World): string | null {
  if (String(w.row.onWay) !== String(w.sent)) return `the row thinks ${w.row.onWay} is on its way, and ${w.sent} is`;
  if (w.boxes[0] !== w.boxes[1]) return "the phone's box and the desk's box differ";
  if (waits(w)) return notSavedWords(w.row) === null ? null : "it says not saved while it is still being sent";
  if (w.boxes[0] !== w.club && notSavedWords(w.row) === null) return `the box shows ${w.boxes[0]}, the club holds ${w.club}, and nothing is said`;
  if (w.owed !== null && (w.boxes[0] !== w.owed || notSavedWords(w.row) === null)) return `${w.owed} was not stored, and it went from the box without a word`;
  return null;
}
/** And from here the person can always get it stored: the signal is back, the box is left as it is, and everything is answered yes. */
function stuck(from: World): string | null {
  const allStored = (w: World): World => (waits(w) ? allStored(EVENTS["the answer is yes"](w)!) : w);
  const quiet = allStored(from);
  let w = allStored(leaveWith(quiet, quiet.boxes[0]));
  w = EVENTS["the screen on its way goes up"](w) ?? w;
  if (w.boxes[0] !== w.club) return "leaving the box again does not get it stored";
  if (notSavedWords(w.row) !== null) return "it is stored and still says it is not saved";
  return boxLeft(w.row, w.boxes[0], w.screen).send ? "a box left as it is, showing what is stored, is sent" : null;
}

describe("a box that saves when it is left", () => {
  it("shows what the club holds, or says it is not saved, after every order of events", () => {
    const faults: string[] = [];
    const reached = new Map<string, number>();
    // One event deeper each time. Two stories that end in the same world are one world, so each is walked on from once.
    const met = new Set([JSON.stringify(OPENED)]);
    let last: { w: World; story: string[] }[] = [{ w: OPENED, story: [] }];
    for (let deep = 1; deep <= 6; deep++) {
      const now: typeof last = [];
      for (const { w, story } of last) {
        for (const [name, happens] of Object.entries(EVENTS)) {
          const next = happens(w);
          if (!next) continue;
          reached.set(name, (reached.get(name) ?? 0) + 1);
          const key = JSON.stringify(next);
          if (met.has(key)) continue;
          met.add(key);
          const told = [...story, name];
          const fault = wrong(next) ?? stuck(next);
          if (fault) faults.push(`${fault}: ${told.join(", ")}`);
          else now.push({ w: next, story: told });
        }
      }
      last = now;
    }
    expect(faults.slice(0, 5)).toEqual([]);
    // CONTROL: every event was reached, many times, so a clean answer is not a walk that went nowhere.
    for (const name of Object.keys(EVENTS)) expect(reached.get(name) ?? 0, name).toBeGreaterThan(100);
  });

  it("CONTROL: the walk sees the fault it is for (compared with the stored figure alone, nothing is sent and nothing said)", () => {
    const lost = EVENTS["the answer is lost, and it was stored"](leaveWith(OPENED, 60))!;
    expect(lost.club).toBe(60);
    expect(wrong(drawn({ ...lost, row: NOTHING_SENT }))).toMatch(/shows 50, the club holds 60, and nothing is said/);
  });

  it("CONTROL: the walk sees a refusal's words taken away by a new screen (60 yes, 70 no, with the screen of the 60 up)", () => {
    const sent = leaveWith(leaveWith(OPENED, 60), 70);
    const up = EVENTS["the screen on its way goes up"](EVENTS["the answer is yes"](sent)!)!;
    const no = EVENTS["the answer is no"](up)!;
    expect([no.club, no.screen, no.boxes[0], wrong(no)]).toEqual([60, 60, 70, null]);
    expect(wrong(drawn({ ...no, row: NOTHING_SENT }))).toMatch(/70 was not stored, and it went from the box without a word/);
  });

  it("what was typed stays in the box when it is left", () => {
    for (const row of [NOTHING_SENT, answeredYes({ onWay: [60] }, 50), answerLost({ onWay: [60] }, "lost"), answeredNo({ onWay: [60] }, "no"), { onWay: [60] }]) {
      for (const typed of [50, 60, 70]) expect(boxShows(boxLeft<number>(row, typed, 50).box, 50), JSON.stringify({ row, typed })).toBe(typed);
    }
  });
});

describe("after an answer was lost", () => {
  const lost = answerLost<number>({ onWay: [60] }, "lost");
  it("the next leave always sends, whatever was typed: the club may hold the 60 or the 50", () => {
    for (const typed of [50, 60, 70]) expect(boxLeft(lost, typed, 50).send, String(typed)).toBe(true);
    // Even once a screen says 60 is stored: it may have been made before the save.
    expect(boxLeft(screenIsUp(lost, 60), 60, 60).send).toBe(true);
  });
  it("a figure it does not take puts back the one last sent, and the words stay", () => {
    expect(boxPutBack(lost, 50)).toEqual({ box: lost, shows: 60 });
  });
  it("a no to the next one does not settle it; a yes does", () => {
    const again = boxLeft(lost, 50, 50).box;
    expect(boxLeft(answeredNo(again, "no"), 50, 50).send).toBe(true);
    const yes = answeredYes(again, 50);
    expect(notSavedWords(yes)).toBeNull();
    expect(boxLeft(yes, 50, 50).send).toBe(false);
  });
});

describe("a form with a Save button asks what the club is known to hold", () => {
  const yes = answeredYes<number>({ onWay: [60] }, 50);
  it("what it last said yes to, until the screen shows it; a no and a lost answer change nothing", () => {
    expect(boxKnown(NOTHING_SENT, 50)).toBe(50);
    expect(boxKnown(yes, 50)).toBe(60);
    expect(boxKnown(screenIsUp(yes, 50), 50), "a screen from before the yes").toBe(60);
    expect(boxKnown(screenIsUp(yes, 80), 80), "somebody else's, on a newer screen").toBe(80);
    expect(boxKnown(answeredNo<number>({ onWay: [60] }, "no"), 50)).toBe(50);
    expect(boxKnown(answeredNo(boxLeft(yes, 70, 50).box, "no"), 50)).toBe(60);
  });
  it("a form owes what the club is not known to hold, and never what it just said yes to", () => {
    expect([boxOwes(NOTHING_SENT, 50, 50), boxOwes(NOTHING_SENT, 60, 50)]).toEqual([false, true]);
    expect([boxOwes(yes, 60, 50), boxOwes(yes, 50, 50)], "60 stored, and the screen still says 50").toEqual([false, true]);
    expect(boxOwes<number>({ onWay: [60] }, 60, 50), "on its way").toBe(true);
    const lost = answerLost<number>({ onWay: [60] }, "lost");
    expect([boxOwes(lost, 60, 50), boxOwes(lost, 50, 50)], "the club may hold either").toEqual([true, true]);
    const refused = answeredNo<number>({ onWay: [60] }, "no");
    expect([boxOwes(refused, 60, 50), boxOwes(refused, 50, 50)]).toEqual([true, false]);
  });
  it("and is unsure from a lost answer until a yes, whatever a no or a screen says after it", () => {
    const lost = answerLost<number>({ onWay: [60] }, "lost");
    expect([NOTHING_SENT, yes, answeredNo<number>({ onWay: [60] }, "no")].map((box) => boxUnsure<number>(box))).toEqual([false, false, false]);
    expect(boxUnsure(lost)).toBe(true);
    expect(boxUnsure(screenIsUp(lost, 60))).toBe(true);
    const again = boxLeft(lost, 50, 50).box;
    expect(boxUnsure(again), "on its way again: that answer decides").toBe(false);
    expect(boxUnsure(answeredNo(again, "no"))).toBe(true);
    expect(boxUnsure(answeredYes(again, 50))).toBe(false);
  });
});

it("a figure the club tidied is never shown as stored, so a box has to read it as the club keeps it (`TypedBoxesOf.read`)", () => {
  // "3 & 2 " is kept as "3 & 2", which the screen said already: no screen ever shows what was sent, and the box goes on showing it.
  const sent = answeredYes(boxLeft<string>(NOTHING_SENT, "3 & 2 ", "3 & 2").box, "3 & 2");
  expect(boxShows(screenIsUp(sent, "3 & 2"), "3 & 2")).toBe("3 & 2 ");
  // Read as the club keeps it, nothing is sent at all.
  expect(boxLeft<string>(NOTHING_SENT, "3 & 2", "3 & 2")).toEqual({ box: NOTHING_SENT, send: false });
});

describe("a row that left the screen", () => {
  it("what the club said yes to is let go: the row comes back with another figure under it", () => {
    const yes = answeredYes<string>({ onWay: ["2 up"] }, "");
    expect(boxShows(screenIsUp(yes, ""), ""), "CONTROL: while the row stays, an old screen does not take it away").toBe("2 up");
    expect(boxShows(screenIsUp(rowGone(yes), ""), "")).toBe("");
  });
  it("what is on its way, and what was not stored, are kept until they are answered or read", () => {
    const no = answeredNo<string>({ onWay: ["2 up"] }, "no");
    expect(rowGone(no)).toBe(no);
    const both = answeredNo(boxLeft(answeredYes<string>({ onWay: ["1 up"] }, ""), "2 up", "").box, "no");
    expect([notSavedWords(rowGone(both)), rowGone(both).held]).toEqual(["no", undefined]);
    expect(rowGone<string>({ onWay: ["3 up"], held: { value: "1 up", over: "" } })).toEqual({ onWay: ["3 up"] });
    expect(notSavedWords(withoutWords(no))).toBeNull();
  });
});

describe("after a no", () => {
  const no = answeredNo<number>({ onWay: [60] }, "no");
  it("it is said, and the same one can be sent again", () => {
    expect(notSavedWords(no)).toBe("no");
    expect(boxLeft(no, 60, 50).send).toBe(true);
  });
  it("the stored one put back sends nothing and takes the words away", () => {
    const left = boxLeft(no, 50, 50);
    expect(left.send).toBe(false);
    expect(notSavedWords(left.box)).toBeNull();
  });
  it("what the club said yes to before it is still what it holds (60 yes, 70 no, and the screen still says 50)", () => {
    const row = answeredNo(boxLeft(answeredYes<number>({ onWay: [60] }, 50), 70, 50).box, "no");
    expect(boxLeft(row, 50, 50).send).toBe(true);
    expect(boxPutBack(row, 50).shows).toBe(60);
  });
  it("the one it belongs to is the one answered, not every one with the same figure (60 no, with 50 and another 60 waiting)", () => {
    const row = answeredNo<number>({ onWay: [60, 50, 60] }, "no");
    expect(boxLeft(row, 50, 50).send).toBe(true);
    expect(notSavedWords(row), "the last one's answer decides").toBeNull();
  });
});
