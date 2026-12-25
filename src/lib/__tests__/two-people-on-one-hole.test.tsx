import { describe, expect, it } from "vitest";
import {
  aFreshPhoneForEachRow, asking, backTo, club, DESK_CASUAL, DESK_SAVED, DESK_SIDE, DESK_TAPPED, doing, end, enter, EVERY_DOOR, MATCH_CARD, MY_CARD, n, named, nextOut, ON_A_PHONE, onMain, onTab, open, out, PARTNER, PARTNER_SIGNED_IN, press, put,
  reload, ROUND_CODE, says, screen, secondOut, settle, shut, SIDE_CARD, TAPPED, TEAM, tryAgain, wait,
  type Card, type Cell, type Door, type Save,
} from "./lost-score-doors";
import { aClubThatReadsTheOrder, sayingItsOrder, theClubPuts } from "./ordered-doors";
import { parkedRows } from "./parked-rows";

/**
 * TWO PEOPLE, ONE HOLE (20 Dec 2026). The QA Director's list for the lost-score fix: the two-phone table (R1 to R19), and two
 * phones, two tabs and Clears. Worked from the list and never from the code; the numbers are the list's.
 *
 * Each name carries the case, the part of the fix that must turn it green, and what the list says of today:
 * RED is wrong on main today, STAY is right and must stay right, NEW was not known until it ran.
 *
 * "Unheard" is a save the club stored and the phone never heard of. "Never arrived" is one the club never had. "Asked" is the
 * two figures put to the person with nothing written; "named" is the screen saying which hole. Hole 1 starts at `mine`.
 *
 * Since 24 Dec 2026 a page says the order of its presses. The groups with rows of Part 2 in them are here on a page that says it
 * (`startInOrder`), with a club that reads it and gives somebody else's score a number of its own (`theClubPuts`). The others are a
 * page from before that, which is still judged as it was.
 */
parkedRows("two-people-on-one-hole.test.tsx");
aFreshPhoneForEachRow();

const unheard = async (save: Save) => {
  await doing(save.arrive);
  await doing(save.lose);
};
const start = (d: Door) => open(d, [d.mine, n, n, n]);
const startInOrder = (d: Door) => open(sayingItsOrder(d), [d.mine, n, n, n]);
const sends = async (hole: number, v: Cell) => {
  await enter(hole, v);
  return nextOut();
};
const stands = (card: Card) => ({ club: card, screen: card, asked: false });
/** The other phone gives hole `hole` a score at the club, whatever else is there. */
const there = (hole: number, v: Cell) => {
  club.held = club.held.map((was, i) => (i === hole - 1 ? v : was));
};

/**
 * THE TWO-PHONE TABLE. The other phone has hole 4 too, in every row, and it is untouched whatever becomes of hole 1.
 * Score entry's tapped match sends its whole card and not the hole, so it has each row a second time with nothing beside it:
 * there hole 1 is the only thing that can be refused.
 */
const TABLE = EVERY_DOOR.flatMap((d) => (d === DESK_TAPPED ? [true, false] : [true]).map((beside) => ({ d, beside, name: `${d.name}${beside ? "" : ", nothing beside it"}` })));
describe.each(TABLE)("the two-phone table, $name", ({ d, beside }) => {
  aClubThatReadsTheOrder();
  const four: Cell = beside ? d.third : n;
  /** The club's hole 1 as the other phone or this one left it, and the other phone's hole beside it. */
  const clubNow = (one: Cell) => {
    theClubPuts(1, one);
    theClubPuts(4, four);
  };
  const asked = (one: Cell) => ({ club: [one, n, n, four], asked: true });
  const ending = () => ({ club: [...club.held], asked: asking() });

  it("R1 (Part 1) STAY: nothing entered on hole 1 here, and they have changed it: theirs comes in with the next hole", async () => {
    await startInOrder(d);
    clubNow(d.other);
    await enter(2, d.oneAgain);
    await settle();
    expect(end()).toEqual(stands([d.other, d.oneAgain, n, four]));
  });

  /** Entered here once. The signal is good, or the first send never arrives and the card goes again. */
  const enteredOnce = async (theirs: Cell, signal: "good" | "lost once") => {
    await startInOrder(d);
    clubNow(theirs);
    if (signal === "lost once") {
      await doing((await sends(1, d.other)).lose);
      await tryAgain();
    } else await enter(1, d.other);
    await settle();
  };
  /** Score entry's tapped match has no Try again: a tap that did not go is made again, or the next one takes it. */
  const SIGNALS = (d === DESK_TAPPED ? ["good"] : ["good", "lost once"]) as ("good" | "lost once")[];
  it.each(SIGNALS)("R2 (Part 1) STAY: entered here, nobody else has touched the hole: it stands (signal %s)", async (signal) => {
    await enteredOnce(d.mine, signal);
    expect(end()).toEqual(stands([d.other, n, n, four]));
  });
  it.each(SIGNALS)("R3 (Part 1) STAY: both entered the same: agreed, and nobody is asked (signal %s)", async (signal) => {
    await enteredOnce(d.other, signal);
    expect(end()).toEqual(stands([d.other, n, n, four]));
  });
  it.each(SIGNALS)("R4, case 28 (Part 1) STAY: entered here, and they have entered another score: asked (signal %s)", async (signal) => {
    await enteredOnce(d.third, signal);
    expect(ending()).toEqual(asked(d.third));
  });

  /** Entered here, then changed to `then`; what the club holds in between, and whether the first save ever got there. */
  const enteredTwice = async (first: "unheard" | "never arrived", clubHolds: Cell, then: Cell) => {
    await startInOrder(d);
    const five = await sends(1, d.other);
    if (first === "unheard") await doing(five.arrive);
    await doing(five.lose);
    clubNow(clubHolds);
    await enter(1, then);
    await settle();
    return five;
  };
  /**
   * R7 and R10 say two things: the person is asked, and is not told it was somebody else. The asking stands on its own here, because it is
   * what keeps the score. The words are in the two rows below: with the order said, the club knows that it WAS somebody else's save.
   */
  it.each([{ what: "I put it back", then: d.mine }, { what: "I entered a third", then: d.third }])(
    "R7 and R10, the asking (Part 2): my first score never arrived, they entered that same score, and $what: asked, and nothing is written",
    async ({ then }) => {
      await enteredTwice("never arrived", d.other, then);
      expect(ending()).toEqual(asked(d.other));
    },
  );
  it("R7, case 45 (Part 2) RED: my first score never arrived, they entered that same score, and I put it back: asked, and not told it was somebody else", async () => {
    await enteredTwice("never arrived", d.other, d.mine);
    expect({ ...ending(), saysSomebodyElse: /somebody else/i.test(says()) }).toEqual({ ...asked(d.other), saysSomebodyElse: false });
  });
  it(`R8 (Part 2) ${onMain(d, DESK_TAPPED)}: my first score unheard, they entered another, and I put it back: asked`, async () => {
    await enteredTwice("unheard", d.third, d.mine);
    expect(ending()).toEqual(asked(d.third));
  });
  it("R9 (Part 2) RED: my first score unheard and still at the club, and I entered a third: the third stands", async () => {
    await enteredTwice("unheard", d.other, d.third);
    expect(end()).toEqual(stands([d.third, n, n, four]));
  });
  it(`R10, case 45 (Part 2) ${beside ? onMain(d, PARTNER, DESK_TAPPED) : "RED"}: my first score never arrived, they entered that same score, and I entered a third: asked, and not told it was somebody else`, async () => {
    await enteredTwice("never arrived", d.other, d.third);
    expect({ ...ending(), saysSomebodyElse: /somebody else/i.test(says()) }).toEqual({ ...asked(d.other), saysSomebodyElse: false });
  });
  it.each([{ what: "put back to what it was", holds: d.mine }, { what: "cleared", holds: n }])(
    "R17, case 55 (Part 2) RED: my first score unheard, then $what by somebody else, and I entered a third: asked",
    async ({ holds }) => {
      await enteredTwice("unheard", holds, d.third);
      expect(ending()).toEqual(asked(holds));
    },
  );
  /** R5, R6 and R13 without a hole beside them are in `no-score-is-lost-between-two-sends`, at seven of these doors. */
  it("R5 (Part 1) STAY: my first score never arrived, and I put it back: put back", async () => {
    await enteredTwice("never arrived", d.mine, d.mine);
    expect(end().club).toEqual([d.mine, n, n, four]);
    expect(asking()).toBe(false);
  });
  it("R6 (Part 1) RED: my first score unheard, and I put it back: put back, and nobody is asked", async () => {
    await enteredTwice("unheard", d.other, d.mine);
    expect(end()).toEqual(stands([d.mine, n, n, four]));
  });
  it("R5 late, R13 (Part 2) RED: the same, and my first score arrives after I put it back: put back", async () => {
    const five = await enteredTwice("never arrived", d.mine, d.mine);
    await doing(five.arrive);
    await settle();
    expect(end().club).toEqual([d.mine, n, n, four]);
    expect(asking()).toBe(false);
  });
});

/** The same card kept by a marker who is signed in is judged by its revision, so it has the row of its own (QA, 20 Dec). */
describe("the two-phone table, a partner's card kept by a marker who is signed in", () => {
  it("R6 (Part 1) NEW: my first score unheard, and I put it back: put back, and nobody is asked", async () => {
    const d = PARTNER_SIGNED_IN;
    await start(d);
    await unheard(await sends(1, d.other));
    there(4, d.third);
    await enter(1, d.mine);
    await settle();
    expect(end()).toEqual(stands([d.mine, n, n, d.third]));
  });
});

/**
 * A SCORE THE CLUB STORED, WHICH SOMEBODY ELSE HAS THEN PUT RIGHT (R11, R12 and cases 5, 24, 25, 26). This phone never heard
 * its score had gone, so it goes again: the correction stands, and the phone says the hole is not as it was entered here. The
 * other phone has hole 4 beside it (case 12), but at Score entry's tapped match, which sends its whole card.
 */
/** Score entry's own cards put a found copy back on the screen and send it when Save is pressed: nobody else can press it for them. */
const WAITS_FOR_SAVE = [DESK_CASUAL, DESK_SAVED, DESK_SIDE, TEAM];
type Way = { way: string; next: boolean; after: (d: Door) => Promise<void> };
const WAYS: Way[] = [
  { way: "the card goes again by itself, or on Try again", next: false, after: tryAgain },
  { way: "the page is loaded again", next: false, after: async (d) => {
    await reload();
    if (WAITS_FOR_SAVE.includes(d)) await tryAgain();
  } },
  { way: "the next hole is entered", next: true, after: (d) => enter(2, d.oneAgain) },
  { way: "the page is loaded again and the next hole is entered", next: true, after: async (d) => {
    await reload();
    await enter(2, d.oneAgain);
  } },
];
/** Score entry's tapped match keeps nothing over a reload and sends nothing by itself: only its next tap can do this. */
const CORRECTED = EVERY_DOOR.flatMap((d) => WAYS.filter((w) => d !== DESK_TAPPED || w === WAYS[2]).map((w) => ({ d, ...w, name: d.name })));
describe.each(CORRECTED)("a stored score put right by somebody else, $name, and $way", ({ d, next, after }) => {
  aClubThatReadsTheOrder();
  it.each([{ what: "put back to what it was", holds: d.mine, no: "R11, cases 5, 24, 26" }, { what: "cleared", holds: n, no: "R12, cases 5, 25" }])(
    "$no (Part 2) RED: $what: it stays so, the hole is named, and the next hole is in",
    async ({ holds }) => {
      const four: Cell = d === DESK_TAPPED ? n : d.third;
      await startInOrder(d);
      expect(named(1), "CONTROL: nothing names hole 1 before").toBe(false);
      await unheard(await sends(1, d.other));
      theClubPuts(1, holds);
      theClubPuts(4, four);
      await after(d);
      await settle();
      const right: Card = [holds, next ? d.oneAgain : n, n, four];
      expect({ club: club.held, screen: screen(), named: named(1) }).toEqual({ club: right, screen: right, named: true });
    },
  );
});

/** CASE 68: the memory of who entered what is not to be cut short by a number of page loads. */
describe.each([TAPPED, MATCH_CARD, ROUND_CODE, DESK_SAVED])("twelve page loads, $name", (d) => {
  aClubThatReadsTheOrder();
  it("case 68 (Part 2) RED: a score unheard, put right by the committee, twelve page loads, and the next hole: the committee's stands", async () => {
    await startInOrder(d);
    const five = await sends(1, d.other);
    await unheard(five);
    theClubPuts(1, d.mine);
    for (let i = 0; i < 12; i++) {
      await reload();
      // No signal yet: whatever the page sends as it opens does not arrive.
      for (const s of out()) await doing(s.lose);
    }
    await enter(2, d.oneAgain);
    await settle();
    expect(club.held).toEqual([d.mine, d.oneAgain, n, n]);
  });
});

describe.each(EVERY_DOOR.filter((d) => d !== DESK_TAPPED))("two phones, $name", (d) => {
  it("case 56, R18 (Part 2) STAY: entered and put back before anything went, they enter another, and the next hole is entered here: theirs comes in, and nobody is asked", async () => {
    await start(d);
    await put(1, d.other);
    await put(1, d.mine);
    there(1, d.third);
    await enter(2, d.oneAgain);
    await settle();
    expect(end()).toEqual(stands([d.third, d.oneAgain, n, n]));
  });
});

/** A refusal brings the other phone's figure onto this one. Here it is taken, and they change their mind. */
const CHOOSES = EVERY_DOOR.filter((d) => d !== PARTNER && d !== DESK_TAPPED);
describe.each(CHOOSES)("a choice between two figures, $name", (d) => {
  it.each([{ they: "take it off", later: n }, { they: "change it", later: d.other }])(
    "case 52 (Part 1) STAY: my score unheard, hole 3 refused and theirs used, then they $they, and the next hole is entered here: theirs stands, and nobody is asked",
    async ({ later }) => {
      await start(d);
      await unheard(await sends(1, d.other));
      there(3, d.third);
      await doing((await sends(3, d.three === d.third ? d.mine : d.three)).answer);
      expect(asking(), "CONTROL: asked about hole 3").toBe(true);
      await press(/^(Use theirs|Discard them)$/);
      await settle();
      expect(screen()[2], "CONTROL: theirs is on this screen").toBe(d.third);
      there(3, later);
      await enter(2, d.oneAgain);
      await settle();
      expect(end()).toEqual(stands([d.other, d.oneAgain, later, n]));
    },
  );
});

describe.each(CHOOSES)("a choice between two figures, and the order they were entered in is said, $name", (d) => {
  aClubThatReadsTheOrder();
  it("case 57 (Part 2) RED: my score unheard, the committee puts it back and changes hole 3, I enter hole 3 and keep mine: theirs on hole 1, named, and mine on hole 3", async () => {
    await startInOrder(d);
    await unheard(await sends(1, d.other));
    theClubPuts(1, d.mine);
    theClubPuts(3, d.other);
    await enter(3, d.three);
    await settle();
    expect(asking(), "CONTROL: asked about hole 3").toBe(true);
    await press(/^(Keep mine|Send these holes)$/);
    await settle();
    expect({ club: club.held, named: named(1) }).toEqual({ club: [d.mine, n, d.three, n], named: true });
  });
});

/** The partner's card takes theirs by itself and says so; every other screen here is told by a press. */
describe.each([...CHOOSES, PARTNER])("theirs is used, and my first save is still on its way, $name", (d) => {
  aClubThatReadsTheOrder();
  it.each([{ first: "after the send failed", opened: false }, { first: "after a reload", opened: true }])(
    "case 64, R19 (Part 2) RED: no answer, and $first theirs is used; they change it, and my first save arrives last: theirs, as they changed it",
    async ({ opened }) => {
      await startInOrder(d);
      const five = await sends(1, d.other);
      await doing(five.lose);
      theClubPuts(1, d.third);
      if (opened) await reload();
      else await tryAgain();
      for (let t = 0; t < 2 && !asking(); t++) {
        await settle();
        if (!asking()) await tryAgain();
      }
      expect([asking(), club.held[0]], "CONTROL: asked, and nothing written over").toEqual([true, d.third]);
      if (d !== PARTNER) await press(/^(Use theirs|Discard them)$/);
      await settle();
      theClubPuts(1, d.mine);
      await doing(five.arrive);
      await settle();
      expect(club.held).toEqual([d.mine, n, n, n]);
    },
  );
});

/** A fourth figure, different from every other in its row. A match hole has only three answers, so there it is taken off. */
const fourth = (d: Door): Cell => (typeof d.mine === "number" ? 8 : n);
describe.each(EVERY_DOOR)("my score, the committee's, and mine again, $name", (d) => {
  it.each([{ then: "nobody acts", holds: undefined }, { then: "the committee enters another", holds: d.third }])(
    "case 73 (Part 2) NEW: my first score unheard, the committee's, the same entered here unheard, then $then, and I enter one more",
    async ({ holds }) => {
      await start(d);
      await unheard(await sends(1, d.other));
      there(1, d.mine);
      await enter(1, d.mine);
      for (let t = 0; t < 2; t++) for (const s of out()) await unheard(s);
      if (holds !== undefined) there(1, holds);
      await enter(1, fourth(d));
      await settle();
      const one = holds ?? fourth(d);
      expect({ club: club.held, asked: asking() }).toEqual({ club: [one, n, n, n], asked: holds !== undefined });
    },
  );
});

/**
 * CASE 71, A FAULT THE FIX FOR SCORE ENTRY BROUGHT IN. The first save takes over twenty seconds and a second goes. The first
 * answer brings the other phone's hole 3 here; the second save is lost. A phone that remembers the whole card it sent writes
 * that hole back after they have changed it.
 */
describe.each([TAPPED, MATCH_CARD, SIDE_CARD])("a hole brought here by one answer, and the next save lost, $name", (d) => {
  it.each([{ they: "take it off", later: n }, { they: "change it", later: d.other }])(
    "case 71 (Part 1) STAY, RED with the Score entry fix: then they $they, and another hole is entered here: theirs stands, and nobody is asked",
    async ({ later }) => {
      await start(d);
      there(3, d.third);
      const first = await sends(1, d.other);
      // A phone sends a second save beside the first only for a score entered over twenty seconds after the first went.
      await wait(21_000);
      await enter(1, d.third);
      const second = await secondOut(first);
      expect(second !== undefined, "CONTROL: a second save went while the first was out").toBe(true);
      await doing(first.answer);
      expect(screen()[2], "CONTROL: their hole 3 is on this screen").toBe(d.third);
      await unheard(second!);
      there(3, later);
      await enter(2, d.oneAgain);
      await settle();
      expect(end()).toEqual(stands([d.third, d.oneAgain, later, n]));
    },
  );
});

/** R14 at the two doors `no-score-is-lost-between-two-sends` does not have it at. */
describe.each([PARTNER, MY_CARD])("a tap between two sends, $name", (d) => {
  it("R14 (Part 1) STAY: theirs comes in with the first answer and mine is entered again while the second save is out: mine stands", async () => {
    await open(d, [n, d.mine, n, n]);
    there(2, d.other);
    const first = await sends(1, d.one);
    await enter(1, d.oneAgain);
    await doing(first.answer);
    const second = await nextOut();
    if (screen()[1] !== d.mine) await enter(2, d.mine);
    await doing(second.answer);
    await settle();
    expect(end()).toEqual(stands([d.oneAgain, d.mine, n, n]));
  });
});

/** Two tabs of one browser share what the phone keeps. (Each has its own tab store in life; here they share that too.) */
describe.each([TAPPED, MATCH_CARD, ROUND_CODE])("two tabs of one phone, $name", (d) => {
  aClubThatReadsTheOrder();
  const twoTabs = async () => {
    await startInOrder(d);
    const five = await sends(1, d.other);
    await doing(five.lose);
    await onTab(1);
    expect(screen()[0], "CONTROL: the second tab has the waiting score").toBe(d.other);
    return five;
  };

  it.each([{ last: "the second", order: [0, 1] }, { last: "the first", order: [1, 0] }])(
    "case 31 (Part 2) STAY: one tab enters hole 3, the other changes hole 1, and $last is the last to be used: both are at the club, or this person is asked",
    async ({ order }) => {
      await twoTabs();
      for (const tab of order) {
        await onTab(tab);
        if (tab === 0) await enter(3, d.three);
        else await enter(1, d.third);
      }
      await settle();
      const both = JSON.stringify(club.held) === JSON.stringify([d.third, n, d.three, n]);
      await onTab(0);
      const askedOnOne = asking();
      await onTab(1);
      expect({ club: club.held, right: both || askedOnOne || asking() }).toEqual({ club: club.held, right: true });
    },
  );

  it("case 31 (Part 2) LIMIT: the same with no signal, and the first tab closed: the open tab's hole is at the club, and the closed tab's can be lost", async () => {
    await twoTabs();
    const noSignal = async () => {
      for (let t = 0; t < 40_000; t += 500) {
        for (const s of out()) await doing(s.lose);
        await wait(500);
      }
    };
    await onTab(0);
    await enter(3, d.three);
    await onTab(1);
    await enter(1, d.third);
    await noSignal();
    await onTab(0);
    await shut();
    await onTab(1);
    await settle();
    console.info(`case 31, ${d.name}: hole 3, entered on the closed tab, is ${club.held[2] === n ? "lost" : "at the club"}`);
    // By round code the open tab took the first tab's copy up, and a copy does not say what it had read (`takeUp`): its next press on
    // that hole is put to the person beside the club's figure, as in the two rows above. Asked is not lost; neither is not allowed.
    expect(club.held[0] === d.third || asking(), `the open tab's hole is neither at the club nor put to this person: the club has ${club.held[0]}`).toBe(true);
    expect([n, d.three], "the closed tab's hole is in, or lost, and never another figure").toContain(club.held[2]);
  });

  it("case 58 (Part 2) RED: the first tab holds a score that has not gone, the second puts the hole back, and the first tab sends: put back, and the hole named", async () => {
    await twoTabs();
    await enter(1, d.mine);
    await settle();
    await onTab(0);
    await settle();
    expect({ club: club.held[0], named: named(1) }).toEqual({ club: d.mine, named: true });
  });

  it(`case 59 (Part 2) ${onMain(d, ROUND_CODE)}: the second tab sends the first tab's score, and the first puts the hole back before its own send: put back, or asked`, async () => {
    await twoTabs();
    for (let t = 0; t < 2 && club.held[0] !== d.other; t++) {
      const [s] = out().length ? out() : [await nextOut(20_000)];
      await doing(s.answer);
    }
    expect(club.held[0], "CONTROL: the score has gone").toBe(d.other);
    await onTab(0);
    if (screen()[0] !== d.mine) await enter(1, d.mine);
    await settle();
    expect(club.held[0] === d.mine || asking(), `put back or asked; the club has ${club.held[0]}`).toBe(true);
  });
});

/** Two pages of one phone, one after the other: the second takes the first one's waiting copy. */
describe.each(ON_A_PHONE)("a page left with a score waiting, $name", (d) => {
  it.each<[string, string, boolean]>([["STAY", "already tried", true], [onMain(d, ROUND_CODE, MY_CARD), "not yet tried", false]])(
    "case 32 (Part 2) %s: a score %s, the page left, put back on the next page and saved, and the first page shown again: put back",
    async (_onMain, _tried, once) => {
      await start(d);
      const first = d.screen();
      if (once) await doing((await sends(1, d.other)).lose);
      else await put(1, d.other);
      await reload();
      // A partner's page opens on the club's score and names the hole, at every opening, until somebody presses it
      // (rulings U1, U3). So the figure is put back by pressing it, though the page shows it already.
      if (d === PARTNER) expect([screen()[0], named(1)], "CONTROL: the club's score, and the hole named").toEqual([d.mine, true]);
      if (d === PARTNER || screen()[0] !== d.mine) await enter(1, d.mine);
      await settle();
      await backTo(first);
      await settle();
      expect(end()).toEqual(stands([d.mine, n, n, n]));
    },
  );
});
