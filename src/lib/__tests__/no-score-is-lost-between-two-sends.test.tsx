import { describe, expect, it } from "vitest";
import {
  aFreshPhoneForEachRow, asking, club, DESK_CASUAL, DESK_SAVED, DESK_SIDE, doing, enter, MATCH_CARD, n, nextOut, open, pair, phone, post, press, ROUND_CODE, screen, settle, SIDE_CARD, TAPPED, wait,
  type Cell, type Door,
} from "./lost-score-doors";
import { aClubThatReadsTheOrder, sayingItsOrder } from "./ordered-doors";
import { act } from "./pressable";
import { parkedRows } from "./parked-rows";
import { MatchKeeper } from "@/components/MatchKeeper";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, resultOnlyColumn } from "@/lib/domain/result-only";
import { refusedOver, resultOver, type ResultSaved } from "@/lib/domain/result-over-holes";
import type { HoleResult } from "@/lib/domain/types";

/**
 * THREE RARE WAYS A SCORE IS LOST WHILE SAVES ARE ON THEIR WAY (20 Dec 2026). Written before the fix.
 *
 *   1. A tap made between two sends is undone by the answer to the second.
 *   2. "Use theirs" pressed while a resend is out puts their OLD result over the one they have since put right.
 *   3. 4, then 5 (no answer came), then 4 again: the club ends on 5 while the phone says 4.
 *
 * The right answer in every row is the last thing a person typed for the hole, knowing what the screen showed them. Nothing
 * here is read off the code. The real screens, their queues, timers and the phone's own store; the rows marked EXPECTED RED
 * TODAY say in the name what the club or the screen ends on now.
 *
 * FOR WHOEVER BUILDS THE FIX: the screens and the club they talk to are in `lost-score-doors.tsx` (`clubWrites` is the
 * stand-in for the server's rule). The steps and the right answers stay as they are.
 */
parkedRows("no-score-is-lost-between-two-sends.test.tsx");
aFreshPhoneForEachRow();

/**
 * 1. A TAP BETWEEN TWO SENDS.
 *
 * Hole 2 is this phone's B, and the other phone has since made it A. The person taps hole 1 and puts it right while that
 * save is out, so a second save follows the first at once. The first answer brings the other phone's A onto the screen.
 * The person sees it, disagrees, and taps B back while the second save is still out.
 */
const twoSends = async (d: Door) => {
  await open(d, [n, d.mine, n, n]);
  club.held = [n, d.other, n, n];
  await enter(1, d.one);
  const first = await nextOut();
  await enter(1, d.oneAgain);
  await doing(first.answer);
  expect(screen(), "CONTROL: the other phone's hole 2 has come onto this screen").toEqual([d.oneAgain, d.other, n, n]);
  return nextOut();
};
/** What the club and the screen have once everything has been answered, and what the club has after the next hole. */
const afterwards = async (d: Door) => {
  await settle();
  const then = { club: [...club.held], screen: screen(), asked: asking() };
  await enter(3, d.three);
  await settle();
  return { ...then, clubAfterHole3: [...club.held] };
};
const stands = (d: Door, two: Cell) => ({ club: [d.oneAgain, two, n, n], screen: [d.oneAgain, two, n, n], asked: false, clubAfterHole3: [d.oneAgain, two, d.three, n] });
const tapsItBack = async (d: Door) => {
  const second = await twoSends(d);
  await enter(2, d.mine);
  await doing(second.answer);
  expect(await afterwards(d)).toEqual(stands(d, d.mine));
};

describe.each([TAPPED, MATCH_CARD, SIDE_CARD])("1. a tap between two sends: $name", (d) => {
  it("EXPECTED RED TODAY: hole 2 put back to mine while the second save is out stands (today the screen turns to the other phone's, and the next hole writes theirs over mine)", () => tapsItBack(d));
});
describe.each([ROUND_CODE, DESK_CASUAL, DESK_SIDE])("1. a tap between two sends: $name", (d) => {
  it("right today, must stay: hole 2 put back to mine while the second save is out stands", () => tapsItBack(d));
});
describe.each([TAPPED, MATCH_CARD, SIDE_CARD, ROUND_CODE, DESK_CASUAL, DESK_SIDE])("1. a tap between two sends, beside it: $name", (d) => {
  it("right today, must stay: hole 2 given a third score there stands", async () => {
    const second = await twoSends(d);
    await enter(2, d.third);
    await doing(second.answer);
    expect(await afterwards(d)).toEqual(stands(d, d.third));
  });

  it("right today, must stay: hole 2 left alone there is the other phone's, shown and kept, and nobody is asked", async () => {
    const second = await twoSends(d);
    await doing(second.answer);
    expect(await afterwards(d)).toEqual(stands(d, d.other));
  });
});

/**
 * 2. A CHOICE MADE WHILE A RESEND IS OUT.
 *
 * Both phones gave hole 2 a score: this one B, the other A. The person is asked, and taps hole 3 first, so the card goes
 * again with B still on it. While it is on its way they answer the question.
 */
const askedWithAResendOut = async (d: Door) => {
  await open(d, [n, n, n, n]);
  club.held = [n, d.other, n, n];
  await enter(2, d.mine);
  await doing((await nextOut()).answer);
  expect([asking(), club.held[1]], "CONTROL: asked, and nothing written over").toEqual([true, d.other]);
  await enter(3, d.three);
  return nextOut();
};

describe.each([TAPPED, MATCH_CARD, SIDE_CARD])("2. a choice made while a resend is out: $name", (d) => {
  /** Both people now say B. Today the club is left with A, which nobody says: the A this person took, and the other has put right. */
  it("EXPECTED RED TODAY: Use theirs, and the other phone has just changed theirs to mine: theirs stands (today their old score is written over it, and nobody is asked)", async () => {
    const resend = await askedWithAResendOut(d);
    await press("Use theirs");
    club.held = [n, d.mine, n, n];
    await doing(resend.answer);
    await settle();
    expect(club.held).toEqual([n, d.mine, d.three, n]);
    expect(asking() || screen()[1] === d.mine, "the screen shows what the club holds, or asks").toBe(true);
  });

  it("right today, must stay: Use theirs, and nothing else has changed: theirs, with hole 3 in", async () => {
    const resend = await askedWithAResendOut(d);
    await press("Use theirs");
    await doing(resend.answer);
    await settle();
    expect({ club: club.held, screen: screen(), asked: asking() }).toEqual({ club: [n, d.other, d.three, n], screen: [n, d.other, d.three, n], asked: false });
  });

  /** A fix that stops counting the resend's B as this phone's own leaves that B at the club: the person has taken it back. */
  it("right today, must stay: Use theirs, and the other phone has taken its score off, so the resend put mine in: mine does not stay", async () => {
    const resend = await askedWithAResendOut(d);
    await press("Use theirs");
    club.held = [n, n, n, n];
    await doing(resend.arrive);
    expect(club.held, "CONTROL: the resend wrote my score where the other phone had cleared it").toEqual([n, d.mine, d.three, n]);
    await doing(resend.answer);
    await settle();
    expect(club.held).toEqual([n, d.other, d.three, n]);
    expect(screen()).toEqual([n, d.other, d.three, n]);
  });

  it("right today, must stay: Use theirs, and the other phone has given it a third score: the third stands and shows", async () => {
    const resend = await askedWithAResendOut(d);
    await press("Use theirs");
    club.held = [n, d.third, n, n];
    await doing(resend.answer);
    await settle();
    expect(club.held).toEqual([n, d.third, d.three, n]);
    expect(screen()).toEqual([n, d.third, d.three, n]);
  });

  it("right today, must stay: Keep mine, and nothing else has changed: mine, with hole 3 in", async () => {
    const resend = await askedWithAResendOut(d);
    await press("Keep mine");
    await doing(resend.answer);
    await settle();
    expect({ club: club.held, screen: screen(), asked: asking() }).toEqual({ club: [n, d.mine, d.three, n], screen: [n, d.mine, d.three, n], asked: false });
  });

  it("right today, must stay: Keep mine, and the other phone has just changed theirs to mine: mine, and nobody is asked again", async () => {
    const resend = await askedWithAResendOut(d);
    await press("Keep mine");
    club.held = [n, d.mine, n, n];
    await doing(resend.answer);
    await settle();
    expect({ club: club.held, screen: screen(), asked: asking() }).toEqual({ club: [n, d.mine, d.three, n], screen: [n, d.mine, d.three, n], asked: false });
  });

  it("right today, must stay: Keep mine, and the other phone has given it a third score: nothing is written over it, and this person is asked again", async () => {
    const resend = await askedWithAResendOut(d);
    await press("Keep mine");
    club.held = [n, d.third, n, n];
    await doing(resend.answer);
    await settle();
    expect([club.held[1], asking()]).toEqual([d.third, true]);
  });
});

/**
 * 3. A SAVE WHOSE ANSWER WAS LOST.
 *
 * Hole 1 is 4. The person makes it 5, the phone loses the signal and never hears; they look again and make it 4. Only this
 * person has touched the hole, so the club has 4 whenever the 5 got there: before the 4, after it, or never.
 */
const backAgain = async (d: Door, then: Cell, the5: "never arrives" | "arrives first" | "arrives last", meanwhile: () => void = () => {}) => {
  await open(d, [d.mine, n, n, n]);
  await enter(1, d.other);
  const unheard = await nextOut();
  if (the5 === "arrives first") await doing(unheard.arrive);
  await doing(unheard.lose);
  meanwhile();
  await enter(1, then);
  await settle();
  if (the5 === "arrives last") await doing(unheard.arrive);
  await settle();
  return { club: club.held[0], screen: screen()[0] };
};
const EVERY_DOOR = [TAPPED, MATCH_CARD, SIDE_CARD, ROUND_CODE, DESK_CASUAL, DESK_SAVED, DESK_SIDE];

/** Told by the order the two were entered in, which a page says since 24 Dec 2026 (`ordered-doors.tsx`). */
describe.each(EVERY_DOOR.map(sayingItsOrder))("3. a save whose answer was lost, and the order of the two is said: $name", (d) => {
  aClubThatReadsTheOrder();
  it("changed and changed back, the lost save arriving LAST: the last score typed stands", async () => {
    expect(await backAgain(d, d.mine, "arrives last")).toEqual({ club: d.mine, screen: d.mine });
  });
});

describe.each(EVERY_DOOR)("3. a save whose answer was lost: $name", (d) => {
  it("EXPECTED RED TODAY: changed and changed back, the lost save having arrived FIRST: the last score typed stands (today changing it back is read as no change, and the club keeps the one taken back)", async () => {
    expect(await backAgain(d, d.mine, "arrives first")).toEqual({ club: d.mine, screen: d.mine });
  });

  it("right today, must stay: changed and changed back, the lost save never arriving", async () => {
    expect(await backAgain(d, d.mine, "never arrives")).toEqual({ club: d.mine, screen: d.mine });
  });

  it("right today, must stay: changed to a third score, the lost save arriving last is refused", async () => {
    expect(await backAgain(d, d.third, "arrives last")).toEqual({ club: d.third, screen: d.third });
  });

  it("right today, must stay: another phone's hole, put in meanwhile, is untouched by the lost save arriving last", async () => {
    await backAgain(d, d.mine, "arrives last", () => {
      club.held = [club.held[0], n, d.three, n];
    });
    expect(club.held.slice(1)).toEqual([n, d.three, n]);
  });
});

/** The same, where the finished match is typed in: 2&1 is corrected to 3&2, nothing is heard, and it is put back to 2&1. */
describe("3. a save whose answer was lost: the Final result form", () => {
  const column = (margin: string) => {
    const holes = marginToHoles("A", margin, 6);
    return { holes, resultOnly: resultOnlyColumn(holes, NO_NINES) };
  };
  let row: { holes: string; resultOnly: string };
  const rowOf = (margin: string) => ({ holes: JSON.stringify(column(margin).holes), resultOnly: column(margin).resultOnly });
  /** The club's rule for a result over a match already entered (`resultOver`), as `applyMatchResult` asks it. */
  const clubWritesResult = (margin: string, startedFrom: HoleResult[][]): ResultSaved => {
    const over = resultOver({ row, total: 6, writing: column(margin), startedFrom });
    if (over !== "write" && over !== "already") return refusedOver(over);
    row = rowOf(margin);
    return { ok: true };
  };
  const save = async (margin: string) => {
    const input = phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.inputMode === "text")[0];
    act(() => (input.props.onChange as (e: unknown) => void)({ target: { value: margin } }));
    phone.press(phone.button("Save result"));
    await wait(10);
  };
  const corrected = async (then: string, the32: "never arrives" | "arrives first" | "arrives last") => {
    row = rowOf("2&1");
    phone.show(
      <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
        match={{ ...pair, holes: column("2&1").holes, resultOnly: NO_NINES }} holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1"
        saveHoles={async () => ({ ok: true })} saveResult={(_id, _winner, margin, _nines, startedFrom) => post(() => clubWritesResult(margin, startedFrom), (words) => ({ ok: false, error: words }))}
      />,
    );
    await wait(10);
    await save("3&2");
    const unheard = await nextOut();
    if (the32 === "arrives first") await doing(unheard.arrive);
    await doing(unheard.lose);
    await wait(10);
    await save(then);
    await settle();
    if (the32 === "arrives last") await doing(unheard.arrive);
    await settle();
    return row;
  };

  it("EXPECTED RED TODAY: 2&1, then 3&2 with no answer, then 2&1, the 3&2 arriving LAST: the club has 2&1 (today it ends on 3&2 under \"Result saved\")", async () => {
    expect(await corrected("2&1", "arrives last")).toEqual(rowOf("2&1"));
  });

  it("right today, must stay: the 3&2 having arrived first, the person is asked, and 2&1 stands", async () => {
    expect(await corrected("2&1", "arrives first")).toEqual(rowOf("2&1"));
  });

  it("right today, must stay: the 3&2 never arriving", async () => {
    expect(await corrected("2&1", "never arrives")).toEqual(rowOf("2&1"));
  });

  it("right today, must stay: changed to 1 UP instead, the 3&2 arriving last is refused", async () => {
    expect(await corrected("1 UP", "arrives last")).toEqual(rowOf("1 UP"));
  });
});
