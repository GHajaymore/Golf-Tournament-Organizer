import { describe, expect, it, vi } from "vitest";
import {
  aFreshPhoneForEachRow, asking, backTo, club, clubWrites, DESK_CASUAL, DESK_GRID, DESK_SAVED, DESK_SIDE, DESK_TAPPED, doing, drawn, end, enter, EVERY_DOOR, MATCH_CARD, MY_CARD, n, named, nextOut,
  ON_A_PHONE, onMain, onTab, open, out, PARTNER, PARTNER_SIGNED_IN, post, press, pressSave, put, reload, ROUND_CODE, says, screen, secondOut, settle, SIDE_CARD, TAPPED, TEAM, tryAgain, wait, phone,
  type Card, type Cell, type Door, type Save,
} from "./lost-score-doors";
import { aClubThatReadsTheOrder, sayingItsOrder, theClubPuts } from "./ordered-doors";
import { act } from "./pressable";
import { parkedRows } from "./parked-rows";
import { PlayCardStep } from "@/components/PlayCardStep";
import type { PlayProps } from "@/components/PlayShell";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { writeWhatChanged, type CardCell } from "@/lib/domain/card-write";
import { answersOf, keptCard } from "@/lib/domain/phone-card";

/**
 * A PERSON'S LAST WORD ON A HOLE STANDS (20 Dec 2026). The QA Director's list for the lost-score fix, one phone and its own
 * saves, and the two-phone table. Worked from the list and never from the code; the numbers are the list's.
 *
 * Each name carries the case, the part of the fix that must turn it green, and what the list says of today:
 * RED is wrong on main today, STAY is right and must stay right, NEW was not known until it ran.
 *
 * "Unheard" is a save the club stored and the phone never heard of. "Never arrived" is one the club never had.
 * Unless a row says so, hole 1 holds `mine`, this phone has seen it, and the other holes are blank.
 *
 * Since 24 Dec 2026 a page says the order of its presses. The rows of Part 2 that this cures are here on a page that says it, with a
 * club that reads it (`ordered-doors.tsx`); every other row is a page from before that, which is still judged as it was.
 */
parkedRows("a-persons-last-word-stands.test.tsx");
aFreshPhoneForEachRow();

/** The answer is lost. `arrived`: the club stored it first. */
const unheard = async (save: Save) => {
  await doing(save.arrive);
  await doing(save.lose);
};
const start = (d: Door, one: Cell = d.mine) => open(d, [one, n, n, n]);
/** A hole is given a score, and the save with it goes; the test decides what becomes of it. */
const sends = async (hole: number, v: Cell) => {
  await enter(hole, v);
  return nextOut();
};
const stands = (card: Card) => ({ club: card, screen: card, asked: false });

/** Three scores for hole 1, and where each save falls at the club. What is not named never arrived; what follows `four` comes in late. */
const threeScores = async (d: Door, order: ("five" | "six" | "four")[]) => {
  const late = order.slice(order.indexOf("four") + 1);
  const early = order.slice(0, order.indexOf("four"));
  await start(d);
  const five = await sends(1, d.other);
  if (early[0] === "five") await doing(five.arrive);
  await doing(five.lose);
  const six = await sends(1, d.third);
  const saves = { five, six, four: { arrive: () => {} } };
  for (const name of early) await doing(saves[name].arrive);
  await doing(six.lose);
  await enter(1, d.mine);
  await settle();
  for (const name of late) await doing(saves[name].arrive);
  await settle();
  return end();
};
/** A save is lost, the page is loaded again and the hole put back, and the save arrives after that. */
const arrivesAfterAReload = async (d: Door) => {
  await start(d);
  const five = await sends(1, d.other);
  await doing(five.lose);
  await reload();
  // A partner's page opens on the club's score and names the hole until somebody presses it (rulings U1, U3), so the figure is put back
  // by pressing it, though the page shows it already.
  if (d.key === PARTNER.key || screen()[0] !== d.mine) await enter(1, d.mine);
  await settle();
  await doing(five.arrive);
  await settle();
  return end();
};
/** This one keeps nothing over a reload and shows the club's result, and a press on it would take the hole off: nobody can put it back again. */
const NOT_PUT_BACK = [DESK_TAPPED];

describe.each(EVERY_DOOR)("one phone and its own saves, $name", (d) => {
  it(`case 1 (Part 1) ${onMain(d, DESK_TAPPED, MY_CARD)}: a blank hole given a score, unheard, then taken off again: blank, and nobody is asked`, async () => {
    await start(d, n);
    await unheard(await sends(1, d.other));
    await enter(1, n);
    await settle();
    expect(end()).toEqual(stands([n, n, n, n]));
  });

  it.each([{ order: ["four"] as const }, { order: ["five", "four"] as const }, { order: ["six", "four"] as const }, { order: ["five", "six", "four"] as const }, { order: ["six", "five", "four"] as const }])(
    `case 2 (Part 1) ${onMain(d, DESK_TAPPED, MY_CARD)}: three scores for one hole, two of them unheard, reaching the club as $order: the last one entered stands`,
    async ({ order }) => {
      expect(await threeScores(d, [...order])).toEqual(stands([d.mine, n, n, n]));
    },
  );

  it(`case 3 (Part 1) ${onMain(d, DESK_TAPPED, MY_CARD)}: put back while the save is still out, and that save is stored and unheard: put back`, async () => {
    await start(d);
    const five = await sends(1, d.other);
    await enter(1, d.mine);
    await unheard(five);
    await settle();
    expect(end()).toEqual(stands([d.mine, n, n, n]));
  });

  it("case 27 (Part 1) STAY: a save that never arrived, nobody else acted, and the next hole is entered: both stand", async () => {
    await start(d);
    await doing((await sends(1, d.other)).lose);
    await enter(2, d.oneAgain);
    await settle();
    expect(end()).toEqual(stands([d.other, d.oneAgain, n, n]));
  });

  it("case 29 (Part 1) STAY: the other phone's change is seen here, and this person enters theirs again: it stands", async () => {
    await start(d);
    await enter(1, d.other);
    await settle();
    club.held = [d.mine, n, n, n];
    await reload();
    expect(screen()[0], "CONTROL: their change is on this screen").toBe(d.mine);
    await enter(1, d.other);
    await settle();
    expect(end()).toEqual(stands([d.other, n, n, n]));
  });

  it("case 30 (Part 1) STAY: one score, another, and the first again, each heard: the last stands", async () => {
    await start(d);
    for (const v of [d.other, d.mine, d.other]) {
      await enter(1, v);
      await settle();
    }
    expect(end()).toEqual(stands([d.other, n, n, n]));
  });

  it(`case 38 (Part 1) ${onMain(d, DESK_TAPPED, MY_CARD)}: the club stores the save and then answers "not saved"; put back: put back`, async () => {
    await start(d);
    const five = await sends(1, d.other);
    await doing(five.arrive);
    await doing(() => five.refuse("Not saved."));
    await enter(1, d.mine);
    await settle();
    expect(end()).toEqual(stands([d.mine, n, n, n]));
  });

  it("case 69 (Part 1) STAY: refused because the round is closed, put back, and the round is reopened: put back, and nothing goes on saying it was not saved", async () => {
    await start(d);
    const five = await sends(1, d.other);
    await doing(() => five.refuse("This round is closed."));
    await enter(1, d.mine);
    await settle();
    expect({ ...end(), saysNotSaved: /not saved|didn.t save|round is closed/i.test(says()) }).toEqual({ ...stands([d.mine, n, n, n]), saysNotSaved: false });
  });

  it("case 11a (Part 1) STAY: the phone will not keep anything: a score, heard, then put back: put back", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error("QuotaExceededError"); } });
    await start(d);
    await enter(1, d.other);
    await settle();
    expect(club.held[0], "CONTROL: the first score is in").toBe(d.other);
    await enter(1, d.mine);
    await settle();
    expect(end()).toEqual(stands([d.mine, n, n, n]));
  });

  it(`case 8a (Part 1) ${onMain(d, ...EVERY_DOOR.filter((x) => x !== MATCH_CARD && x !== SIDE_CARD))}: a save unheard, the page loaded again, and then put back: put back`, async () => {
    await start(d);
    await unheard(await sends(1, d.other));
    await reload();
    if (screen()[0] !== d.mine) await enter(1, d.mine);
    await settle();
    expect(end()).toEqual(stands([d.mine, n, n, n]));
  });

  if (NOT_PUT_BACK.includes(d)) {
    it("case 8c (Part 2) RED: no answer, the page loaded again and put back, and the first save arrives after that: put back", async () => {
      expect(await arrivesAfterAReload(d)).toEqual(stands([d.mine, n, n, n]));
    });
  }
});

describe.each(EVERY_DOOR.map(sayingItsOrder))("one phone and its own saves, and the order they were entered in is said, $name", (d) => {
  aClubThatReadsTheOrder();
  it.each([
    { order: ["four", "five"] as const }, { order: ["four", "six"] as const }, { order: ["five", "four", "six"] as const },
    { order: ["six", "four", "five"] as const }, { order: ["four", "five", "six"] as const }, { order: ["four", "six", "five"] as const },
  ])("case 2 (Part 2): three scores for one hole, two of them unheard, reaching the club as $order: the last one entered stands", async ({ order }) => {
    expect(await threeScores(d, [...order])).toEqual(stands([d.mine, n, n, n]));
  });
});
describe.each(EVERY_DOOR.filter((d) => !NOT_PUT_BACK.includes(d)).map(sayingItsOrder))("one phone and its own saves, and the order they were entered in is said, $name", (d) => {
  aClubThatReadsTheOrder();
  it("case 8c (Part 2): no answer, the page loaded again and put back, and the first save arrives after that: put back", async () => {
    expect(await arrivesAfterAReload(d)).toEqual(stands([d.mine, n, n, n]));
  });
});

/** Score entry's tapped match sends each tap as it is made and keeps nothing: there is no "entered and not yet sent" there. */
describe.each(EVERY_DOOR.filter((d) => d !== DESK_TAPPED))("one phone and its own saves, $name", (d) => {
  it(`case 8b (Part 1) ${onMain(d, ROUND_CODE)}: a save unheard, put back, and the page loaded again before that goes: put back`, async () => {
    await start(d);
    await unheard(await sends(1, d.other));
    await put(1, d.mine);
    await reload();
    await pressSave();
    await settle();
    expect(end()).toEqual(stands([d.mine, n, n, n]));
  });
});

/** The choice between two figures is on these screens. The partner's card and Score entry's tapped match say it in words. */
const CHOOSES = EVERY_DOOR.filter((d) => d !== PARTNER && d !== DESK_TAPPED);
/** A partner's card kept by a marker who is signed in is judged by its revision, so it has the reload row of its own (QA, 20 Dec). */
describe("one phone and its own saves, a partner's card kept by a marker who is signed in", () => {
  it("case 8a (Part 1) NEW: a save unheard, the page loaded again, and then put back: put back", async () => {
    const d = PARTNER_SIGNED_IN;
    await start(d);
    await unheard(await sends(1, d.other));
    await reload();
    expect(screen()[0], "CONTROL: the score that landed is on the card").toBe(d.other);
    await enter(1, d.mine);
    await settle();
    expect(end()).toEqual(stands([d.mine, n, n, n]));
  });
});

/** Hole 3 is the other phone's third figure. Hole 1 was changed, unheard, and put back; hole 3 is given this person's own. */
const refusedOnHole3 = async (d: Door, theyScoreHole3: () => void) => {
  await start(d);
  const five = await sends(1, d.other);
  theyScoreHole3();
  await enter(1, d.mine);
  // A phone sends a second save beside the first only for a score entered over twenty seconds after the first went.
  await wait(21_000);
  await enter(3, d.three);
  let second = await secondOut(five);
  if (!second) {
    // Score entry sends one save at a time: the first is given up, and the card is sent again.
    await doing(five.lose);
    await tryAgain();
    second = await nextOut(20_000);
  }
  await doing(second.answer);
  expect([asking(), named(3), club.held[2]], "CONTROL: asked about hole 3, and nothing written over it").toEqual([true, true, d.other]);
  return five;
};
/** The four cards of Score entry, whose first save could still land over the hole put back after the choice. */
const ONE_AT_A_TIME = [DESK_CASUAL, DESK_SAVED, DESK_SIDE, TEAM];
describe.each(ONE_AT_A_TIME.map(sayingItsOrder))("one phone and its own saves, and the order they were entered in is said, $name", (d) => {
  aClubThatReadsTheOrder();
  it("case 35 (Part 2): put back, another hole refused, \"Keep mine\", and the first save arrives after the choice: both are this person's", async () => {
    const five = await refusedOnHole3(d, () => theClubPuts(3, d.other));
    await press("Keep mine");
    await settle();
    await unheard(five);
    await settle();
    expect(end()).toEqual(stands([d.mine, n, d.three, n]));
  });
});

describe.each(CHOOSES)("one phone and its own saves, $name", (d) => {
  const theirsOnHole3 = () => {
    club.held = [d.mine, n, d.other, n];
  };
  it("case 35 (Part 1) NEW: put back, another hole refused, the first save arrives, and \"Keep mine\": both are this person's, asked about the other hole only", async () => {
    const five = await refusedOnHole3(d, theirsOnHole3);
    const askedAboutHole1 = named(1);
    await unheard(five);
    await press("Keep mine");
    await settle();
    expect({ ...end(), askedAboutHole1 }).toEqual({ ...stands([d.mine, n, d.three, n]), askedAboutHole1: false });
  });
  // Score entry's four are above, on a page that says its order.
  if (!ONE_AT_A_TIME.includes(d)) {
    it("case 35 (Part 2) NEW: the same, the first save arriving after the choice: both are this person's", async () => {
      const five = await refusedOnHole3(d, theirsOnHole3);
      await press("Keep mine");
      await settle();
      await unheard(five);
      await settle();
      expect(end()).toEqual(stands([d.mine, n, d.three, n]));
    });
  }

  it.each([{ again: "on Keep mine, asked once more at most", reloaded: false }, { again: "from the page loaded again", reloaded: true }])("case 36 (Part 1) STAY: refused over the other phone's figure, which they then take off, and the same card goes again $again: it is written", async ({ reloaded }) => {
    await start(d);
    club.held = [d.mine, n, d.other, n];
    await doing((await sends(3, d.three)).answer);
    expect([asking(), club.held[2]], "CONTROL: asked, and nothing written over").toEqual([true, d.other]);
    club.held = [d.mine, n, n, n];
    if (reloaded) await reload();
    for (let t = 0; t < 2; t++) {
      if (asking()) await press(/^(Keep mine|Send these holes)$/);
      else await pressSave();
      await settle();
    }
    expect(end()).toEqual(stands([d.mine, n, d.three, n]));
  });
});

/** The first save takes over twenty seconds, so a second goes with the hole put back. */
const twoOut = async (d: Door, lands: "in order" | "second first", heard: "in order" | "second first") => {
  await start(d);
  const five = await sends(1, d.other);
  await wait(21_000);
  await enter(1, d.mine);
  const four = await secondOut(five);
  const went = four !== undefined;
  for (const s of lands === "in order" ? [five, four] : [four, five]) if (s) await doing(s.arrive);
  for (const s of heard === "in order" ? [five, four] : [four, five]) if (s) await doing(s.answer);
  await settle();
  return { ...end(), aSecondSaveWent: went };
};
describe.each(ON_A_PHONE.map(sayingItsOrder))("one phone, two saves out at once, and the order they were entered in is said, $name", (d) => {
  aClubThatReadsTheOrder();
  it("case 4 (Part 2): the second save lands first, the answers are heard in order: put back", async () => {
    expect(await twoOut(d, "second first", "in order")).toEqual({ ...stands([d.mine, n, n, n]), aSecondSaveWent: true });
  });
});

describe.each(ON_A_PHONE)("one phone, two saves out at once, $name", (d) => {
  const right = { ...stands([d.mine, n, n, n]), aSecondSaveWent: true };
  it.each([{ heard: "in order" as const }, { heard: "second first" as const }])("case 4 (Part 1) NEW: the saves land in order, the answers are heard $heard: put back", async ({ heard }) => {
    expect(await twoOut(d, "in order", heard)).toEqual(right);
  });
  it("case 4 (Part 2) NEW: the second save lands first, the answers are heard 'second first': put back", async () => {
    expect(await twoOut(d, "second first", "second first")).toEqual(right);
  });

  it.each([{ hole: 2, card: (): Card => [d.mine, n, n, n] }, { hole: 4, card: (): Card => [d.mine, d.third, d.third, n] }])(
    "case 54 (Part 1) STAY: hole 1 saved, hole $hole saved, and the first answer comes after the second: both stand",
    async ({ hole, card }) => {
      await open(d, card());
      const first = await sends(1, d.other);
      await wait(21_000);
      await enter(hole, d.oneAgain);
      const second = await secondOut(first);
      expect(second !== undefined, "CONTROL: a second save went while the first was out").toBe(true);
      await doing(first.arrive);
      await doing(second!.answer);
      await doing(first.answer);
      await settle();
      const right = card();
      right[0] = d.other;
      right[hole - 1] = d.oneAgain;
      expect(end()).toEqual(stands(right));
    },
  );

  it("case 53 (Part 1) RED: a save unheard, put back, twenty-five sends fail, and the signal returns: put back", async () => {
    await start(d);
    await unheard(await sends(1, d.other));
    await enter(1, d.mine);
    let two: Cell = n;
    for (let i = 0; i < 25; i++) {
      two = i % 2 ? d.oneAgain : d.one;
      await enter(2, two);
      await doing((await nextOut(40_000)).lose);
    }
    await settle();
    expect(end()).toEqual(stands([d.mine, two, n, n]));
  }, 60_000);

  it("case 10 (Part 1) STAY: a saved score, and the next hole entered on a page drawn before it: both stand", async () => {
    await start(d);
    const drawnBefore = d.screen();
    await enter(1, d.other);
    await settle();
    await backTo(drawnBefore);
    await enter(2, d.oneAgain);
    await settle();
    expect(end()).toEqual(stands([d.other, d.oneAgain, n, n]));
  });
});

describe.each([TAPPED, MATCH_CARD, ROUND_CODE])("two tabs of one phone, $name", (d) => {
  it("case 9 (Part 2) STAY: both tabs open one waiting copy, the first sends it, the second enters the next hole: both stand", async () => {
    await start(d);
    await doing((await sends(1, d.other)).lose);
    await onTab(1);
    expect(screen()[0], "CONTROL: the second tab has the waiting score").toBe(d.other);
    await onTab(0);
    await settle();
    await onTab(1);
    await enter(2, d.oneAgain);
    await settle();
    expect(end()).toEqual(stands([d.other, d.oneAgain, n, n]));
  });
});

/**
 * What a page of the release before this one left on the phone, as that page writes it: `mine` read, `other` entered, not sent.
 * The partner's card never puts an old copy over a score the club has: it says it. So there the copy is of a hole still blank.
 */
const LEFT: { d: Door; kept: Record<string, unknown>; from?: null }[] = [
  { d: TAPPED, kept: { "pending-card:s1:match-a:m1": { strokes: ["A", n, n, n], read: ["B", n, n, n] } } },
  { d: MATCH_CARD, kept: { "pending-card:s1:ann:m1": { strokes: [6, n, n, n], read: [4, n, n, n] } } },
  { d: ROUND_CODE, kept: { "pending-card:s1:ann": ["H6", n, n, n], "club-held:s1:ann": [4, n, n, n] } },
  { d: PARTNER, kept: { "pending-card:s1:ben": ["H6", n, n, n], "club-held:s1:ben": [n, n, n, n] }, from: n },
  { d: MY_CARD, kept: { "pending-card:s1:ann": ["H6", n, n, n], "club-held:s1:ann": ["H4", n, n, n] } },
  { d: DESK_SAVED, kept: { "typed-card:s1:ann": { cells: ["H6", n, n, n], read: ["H4", n, n, n] } } },
];
describe.each(LEFT.map((l) => ({ ...l, name: l.d.name })))("a copy the release before left on the phone, $name", ({ d, kept, from }) => {
  it("case 11b (Part 1) STAY: its score is sent, and not lost", async () => {
    for (const [key, copy] of Object.entries(kept)) localStorage.setItem(`tourneyhq:${key}`, JSON.stringify(copy));
    await start(d, from === undefined ? d.mine : from);
    expect(screen()[0], "CONTROL: the copy is read").toBe(d.other);
    // An old copy does not say what it had read, so the two figures may be put to the person: this one is kept.
    for (let t = 0; t < 2; t++) {
      if (asking()) await press(/^(Keep mine|Send these holes)$/);
      await pressSave();
      await settle();
    }
    expect(end()).toEqual(stands([d.other, n, n, n]));
  });
});
describe("a copy the release before left on the phone, a partner's card with another score at the club", () => {
  it("case 11b (Part 1) STAY: the club's is shown, and the one not sent is said with its hole", async () => {
    localStorage.setItem("tourneyhq:pending-card:s1:ben", JSON.stringify(["H6", n, n, n]));
    localStorage.setItem("tourneyhq:club-held:s1:ben", JSON.stringify(["H4", n, n, n]));
    await start(PARTNER);
    await settle();
    expect({ club: club.held, screen: screen(), said: /not sent, for hole 1 \(6\)/.test(says()) }).toEqual({ club: [4, n, n, n], screen: [4, n, n, n], said: true });
  });
});

/** PICKED UP, AND HOLED. One hole, one figure, and what is said of it changes. */
const pickUp = async (id: string) => {
  act(() => drawn.pages[0].onPickUp!(id, 0, true));
  await wait(0);
};
describe("a side's ball picked up, and holed, and the order that was entered in is said", () => {
  const sideCard = sayingItsOrder(SIDE_CARD);
  aClubThatReadsTheOrder();
  it("case 15 (Part 2): holed, unheard, then picked up: picked up", async () => {
    await open(sideCard, [n, n, n, n]);
    await unheard(await sends(1, 5));
    await pickUp("me");
    await settle();
    expect({ club: club.held, asked: asking() }).toEqual({ club: ["P", n, n, n], asked: false });
  });
  it("case 15 (Part 2): picked up, unheard, then holed: holed", async () => {
    await open(sideCard, [n, n, n, n]);
    await pickUp("me");
    await unheard(await nextOut());
    expect(club.held[0], "CONTROL: the club has the pick-up").toBe("P");
    await enter(1, 5);
    await settle();
    expect({ club: club.held, asked: asking() }).toEqual({ club: [5, n, n, n], asked: false });
  });
});
describe("picked up, and holed", () => {
  /** The player's own card in a Stableford round: 6 on a par 4 is what a pick-up is recorded as, and 6 can be holed too. */
  const ownCard = async () => {
    let row: CardCell[] = [n, n, n, n];
    const props = {
      stage: "card", stageId: "s1", playerId: "ann", playerName: "Ann Zz", holes: 4, pars: [4, 4, 4, 4], card: [n, n, n, n], scoringBasis: "points", roundFormat: "Stableford",
      strokeIndex: [1, 2, 3, 4], shots: [0, 0, 0, 0],
    } as unknown as PlayProps;
    club.marked = (card, marks, read, readMarks) => {
      const verdict = writeWhatChanged<CardCell>({ read: answersOf(keptCard(read, readMarks, 4)), sent: answersOf(keptCard(card, marks, 4)), stored: row });
      if (verdict.ok) row = verdict.card;
      const held = { card: row.map((v) => (v === "P" ? 6 : v)), pickUps: row.map((v) => (v === null ? null : v === "P")) };
      return verdict.ok ? { ok: true, ...held } : { ok: false, error: "Two scores.", ...held };
    };
    phone.show(<PlayCardStep {...props} />);
    await wait(10);
    return { row: () => row };
  };
  const mineIs = async (how: "holed" | "picked up") => {
    if (how === "picked up") await pickUp("me");
    else act(() => drawn.pages[0].onSet!("me", 0, 6));
    await wait(0);
  };
  it.each([{ first: "holed" as const, last: "picked up" as const, right: "P" as const }, { first: "picked up" as const, last: "holed" as const, right: 6 as const }])(
    "case 15 (Part 1) STAY: a player's own 6, $first and unheard, then $last: $last",
    async ({ first, last, right }) => {
      const club1 = await ownCard();
      await mineIs(first);
      await unheard(await nextOut());
      expect(club1.row()[0], "CONTROL: the club has the first").toBe(right === "P" ? 6 : "P");
      await mineIs(last);
      await settle();
      expect({ club: club1.row()[0], asked: asking() }).toEqual({ club: right, asked: false });
    },
  );
});

/** CLEAR ON SCORE ENTRY: the one button that takes every hole off. */
const clearedUnheard = async (d: Door) => {
  await open(d, [d.mine, d.third, n, n]);
  await press("Clear");
  await unheard(await nextOut());
  expect(club.held, "CONTROL: the club has cleared the match").toEqual([n, n, n, n]);
};
describe("Clear pressed, and its answer lost, and the order of the two is said", () => {
  aClubThatReadsTheOrder();
  it("case 63 (Part 2): then hole 1 is given a score, and nobody else acted: that hole, and nothing else", async () => {
    const d = sayingItsOrder(DESK_GRID);
    await clearedUnheard(d);
    await press("Hole 1 halved");
    await settle();
    expect({ club: club.held, asked: asking() }).toEqual({ club: [d.oneAgain, n, n, n], asked: false });
  });
});
describe("Clear pressed, and its answer lost", () => {
  it("case 63 (Part 2) NEW: then hole 1 is given a score, and the other phone has since given the hole a score", async () => {
    const d = DESK_GRID;
    await clearedUnheard(d);
    club.held = [d.other, n, n, n];
    await press("Hole 1 halved");
    await settle();
    expect({ club: club.held, asked: asking() }).toEqual({ club: [d.other, n, n, n], asked: true });
  });
});

/** FOUR CARDS UNDER ONE SAVE. Each card is its own save: what becomes of one says nothing of the others. */
describe("Score entry, four cards and one Save", () => {
  const FOUR = ["ann", "bea", "cal", "dee"];
  it.each<[string, string, number]>([["STAY", "left as it was entered", 6], ["RED", "put back", 4]])(
    "case 7 (Part 1) %s: one card refused and one answer lost, that card %s, and Save pressed twice: the refused card asks, the lost one goes again, every figure is the last entered",
    async (_onMain, _cal, calIs) => {
      const held = Object.fromEntries(FOUR.map((id): [string, Card] => [id, [4, n, n, n]]));
      const whose: string[] = [];
      club.send = (sent) => {
        whose.push(sent.id);
        return post(() => {
          club.held = held[sent.id];
          const said = clubWrites(sent);
          held[sent.id] = club.held;
          return said;
        }, (words) => ({ ok: false, stored: null, words }));
      };
      const players = FOUR.map((id) => ({ id, name: `${id[0].toUpperCase()}${id.slice(1)} Zz`, handicap: 0 }));
      phone.show(
        <StrokePlayEntry
          pars={[4, 4, 4, 4]} strokeIndex={[1, 2, 3, 4]} holes={4} casual={false} yards={[]} stageId="s1" players={players as never}
          cardsByPlayer={Object.fromEntries(FOUR.map((id) => [id, ["H4", n, n, n] as const])) as never}
          teeGroups={[{ name: "Group 1", time: "", playerIds: FOUR }] as never}
        />,
      );
      await wait(10);
      for (const id of FOUR) act(() => drawn.pages[0].onSet!(id, 0, 6));
      held.bea = [7, n, n, n];
      /** Save, pressed `times` before anything is heard; then every save that goes is answered, Cal's lost where the row says so. */
      const save = async (times: number, calUnheard: boolean) => {
        for (let i = 0; i < times; i++) {
          const button = phone.button(/Save scorecard/);
          if (!button.props.disabled) phone.press(button);
        }
        for (let t = 0; t < 40; t++) {
          for (const one of out()) {
            await doing(one.arrive);
            await doing(calUnheard && whose[club.sends.indexOf(one)] === "cal" ? one.lose : one.answer);
          }
          await wait(100);
        }
      };
      await save(1, true);
      expect({ whose: [...whose].sort(), cal: held.cal[0] }, "CONTROL: four saves went, and the club stored Cal's").toEqual({ whose: FOUR, cal: 6 });
      if (calIs === 4) act(() => drawn.pages[0].onSet!("cal", 0, 4));
      await save(2, false);
      expect({ held: FOUR.map((id) => held[id][0]), asked: asking(), saysWhose: says().includes("Bea Zz") }).toEqual({ held: [6, 7, calIs, 6], asked: true, saysWhose: true });
    },
  );
});
