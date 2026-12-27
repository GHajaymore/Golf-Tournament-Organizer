import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import {
  aFreshPhoneForEachRow, asking, backTo, byRoundCode, club, doing, drawn, DESK_CASUAL, DESK_SAVED, DESK_SIDE, enter, MATCH_CARD, MY_CARD, mySignedCardUnmarked, n,
  nextOut, open, out, PARTNER, PARTNER_SIGNED_IN, phone, press, put,
  ROUND_CODE, says, screen, settle, shut, SIDE_CARD, TAPPED, TEAM, wait, type Card, type Cell, type Door, type Save,
} from "./lost-score-doors";
import { forgetUnsent } from "@/components/usePlayKeeper";
import { cardRevision, clubHeldKey, partnersHoldUnsent, pendingKey, unansweredKey } from "@/lib/domain/pending-card";
import { ScoreRefused } from "@/lib/domain/score-refusal";

/**
 * WHAT A PAGE OPENED AGAIN MAY SEND (20 Dec 2026). The rows N5 to N15 of QA's rulings U1 to U8 on Part 1 of the lost-score fix,
 * each end worked from the ruling by hand.
 *
 * A save nobody answered for, and the page opened again. Where the club's score is put on the card in place of this phone's, the
 * hole is SET ASIDE: it is never sent by itself, it is named until the hole is pressed or the club is heard on it, and no press
 * anywhere else is a press on it. Only a hole a person put back, or pressed, goes.
 *
 * Four holes, par 4. The club's 1st is a 4 unless a row says so; a 6 is what this phone entered, a 7 is somebody else's.
 */
aFreshPhoneForEachRow();

const PARTNERS = [PARTNER, PARTNER_SIGNED_IN];
const OWN = [ROUND_CODE, MY_CARD];
const FOUR = [...PARTNERS, ...OWN];
const partners = (d: Door) => PARTNERS.includes(d);
/** Whose card the phone keeps it under. */
const keeps = (d: Door) => (partners(d) ? "ben" : "ann");

/** The words are the ruling's, to the letter. */
const another = (d: Door, scores: string) =>
  `${partners(d) ? "Ben: this" : "This"} phone had another score, not sent, for hole ${scores}. The club’s is shown. Check it.`;
const cleared = (d: Door, ...holes: number[]) => {
  const hole = partners(d) ? "Ben: hole" : "Hole";
  return holes.length > 1
    ? `${hole}s ${holes.join(", ")} were cleared on this phone, not sent. The club’s is shown. Clear them again if they should be blank.`
    : `${hole} ${holes[0]} was cleared on this phone, not sent. The club’s is shown. Clear it again if it should be blank.`;
};
const NOTE = /had another score|(was|were) cleared on this phone/i;
const bare = (words: string) => words.replace(/\s+/g, "");
/** The sentence, where the page says it; else everything the page does say, so that a red prints it. */
const told = (words: string) => (bare(says()).includes(bare(words)) ? words : says().trim() || "(the page says nothing)");
/** Nothing, where no hole is named as not sent; else everything the page says. */
const unnamed = () => (NOTE.test(says()) ? says().trim() : "");

/** The door this row is about. */
let door: Door = PARTNER;
/** How many saves had left the phone when the page was opened this time. */
let opened = 0;
const sent = () => club.carried.slice(opened).map((s) => s.card);
/** What the club and the screen hold, whether the player is put a choice, and which hole is named: `note` is exact, "" is none. */
const ends = (note: string) => ({ club: [...club.held], screen: screen(), asked: !partners(door) && asking(), note: note ? told(note) : unnamed() });
const right = (held: Card, shown: Card, note: string) => ({ club: held, screen: shown, asked: false, note });

const starts = async (d: Door, held: Card = [4, n, n, n]) => {
  door = d;
  await open(d, held);
};
const loseAll = async () => {
  for (const s of out()) await doing(s.lose);
};
/** The holes are given their scores in one go, and the answer to that save is never heard. It can still `arrive`. */
const unheard = async (...holes: [hole: number, v: Cell][]): Promise<Save> => {
  for (const [hole, v] of holes) await put(hole, v);
  const save = await nextOut();
  await doing(save.lose);
  return save;
};
const lands = async (save: Save, hole1: Cell) => {
  await doing(save.arrive);
  expect(club.held[0], "CONTROL: it landed").toBe(hole1);
};
/** The page is closed, whatever it sent in closing is lost, and it is opened again: as the club stands, or as `page` was drawn. */
const opensAgain = async (page: ReactElement = door.screen()) => {
  await shut();
  await loseAll();
  opened = club.carried.length;
  await backTo(page);
};
/** The page as it was drawn while the club held this card: read before a save that has landed since. */
const drawnFrom = (held: Card, draw: () => ReactElement = door.screen): ReactElement => {
  const now = club.held;
  club.held = [...held];
  const page = draw();
  club.held = now;
  return page;
};
/** The signal comes back twice, and twenty seconds go by each time: whatever the page sends by itself has gone and is answered. */
const quiet = async () => {
  for (let i = 0; i < 2; i += 1) {
    phone.heard("online");
    await settle();
  }
};
/** The memory of scores sent and never answered for, and no copy of the card beside it. */
const remembers = async (d: Door, memory: unknown, held: Card, draw: () => ReactElement = d.screen) => {
  await starts(d, held);
  await shut();
  phone.kept.set(unansweredKey("s1", keeps(d)), JSON.stringify(memory));
  opened = club.carried.length;
  await backTo(draw());
};
/** The club says no, in words, and holds what it held. The phone hears that, and the page is closed. */
const refusedInWords = async (hole: number, v: Cell) => {
  const takes = club.send;
  const no = "Not now, says the club.";
  club.send = async (save) => {
    club.carried.push(save);
    // Signed in the refusal is thrown with its sentence in the digest; by round code it is an answer that says no.
    if (door === MY_CARD || door === PARTNER_SIGNED_IN) throw new ScoreRefused(no);
    return { ok: false, stored: null, words: no };
  };
  await put(hole, v);
  await wait(1_000);
  expect(club.carried.length, "CONTROL: it was sent, and refused").toBeGreaterThan(0);
  await shut();
  club.send = takes;
};

const SIX = [[0, ["H6"]]];
const EMPTIED = [[0, [null]]];

describe.each(PARTNERS)("a score for a partner nobody answered for, $name", (d) => {
  /** A 6 goes and is not heard of; the page is opened again on the club's 4. */
  const setAside = async () => {
    await starts(d);
    const six = await unheard([1, 6]);
    await opensAgain();
    expect(screen(), "CONTROL: the club's 4 is shown").toEqual([4, n, n, n]);
    return six;
  };

  it("N5: it lands after the page is opened again, and nobody presses: nothing is sent, the club keeps the 6, and the hole is named", async () => {
    await lands(await setAside(), 6);
    await quiet();
    expect({ sent: sent(), ...ends(another(d, "1 (6)")) }).toEqual({ sent: [], ...right([6, n, n, n], [4, n, n, n], another(d, "1 (6)")) });
  });

  it("N5, and then the 2nd is scored: both stand, and the 6 is said as it comes on to the card", async () => {
    await lands(await setAside(), 6);
    await quiet();
    await put(2, 5);
    await settle();
    expect({ ...ends(""), said: told("Hole 1 is now 6") }).toEqual({ ...right([6, 5, n, n], [6, 5, n, n], ""), said: "Hole 1 is now 6" });
  });

  it("N6: it had landed, and the card is drawn again from before that: nothing is sent, the club keeps the 6, and the hole is named", async () => {
    await starts(d);
    await lands(await unheard([1, 6]), 6);
    await opensAgain(drawnFrom([4, n, n, n]));
    await quiet();
    expect({ sent: sent(), ...ends(another(d, "1 (6)")) }).toEqual({ sent: [], ...right([6, n, n, n], [4, n, n, n], another(d, "1 (6)")) });
  });

  it("N6, and then the 2nd is scored: both stand", async () => {
    await starts(d);
    await lands(await unheard([1, 6]), 6);
    await opensAgain(drawnFrom([4, n, n, n]));
    await quiet();
    await put(2, 5);
    await settle();
    expect(ends("")).toEqual(right([6, 5, n, n], [6, 5, n, n], ""));
  });

  it("N6's twin: the older page has the hole blank: no blank is sent over the 6", async () => {
    await starts(d);
    await lands(await unheard([1, 6]), 6);
    await opensAgain(drawnFrom([n, n, n, n]));
    await quiet();
    expect({ sent: sent(), ...ends(another(d, "1 (6)")) }).toEqual({ sent: [], ...right([6, n, n, n], [n, n, n, n], another(d, "1 (6)")) });
  });

  it("N6's twin, and then the 2nd is scored: both stand", async () => {
    await starts(d);
    await lands(await unheard([1, 6]), 6);
    await opensAgain(drawnFrom([n, n, n, n]));
    await quiet();
    await put(2, 5);
    await settle();
    expect(ends("")).toEqual(right([6, 5, n, n], [6, 5, n, n], ""));
  });

  /** N5, and the save with the 2nd is not heard of either, and never arrives. */
  const andTheSecond = async () => {
    await lands(await setAside(), 6);
    await unheard([2, 5]);
  };
  it("N8 (a): the save with the 2nd is not heard of, and the page is opened again from before the 6: the 1st is named as it opens", async () => {
    await andTheSecond();
    await opensAgain(drawnFrom([4, n, n, n]));
    expect({ screen: screen(), note: told(another(d, "1 (6)")) }).toEqual({ screen: [4, 5, n, n], note: another(d, "1 (6)") });
  });

  it.each<{ as: string; from: Card }>([{ as: "(a), drawn with the 4", from: [4, n, n, n] }, { as: "(b), drawn with the 6", from: [6, n, n, n] }])(
    "N8 $as: the 2nd goes by itself and the 6 stays",
    async ({ from }) => {
      await andTheSecond();
      await opensAgain(drawnFrom(from));
      await quiet();
      expect(ends("")).toEqual(right([6, 5, n, n], [6, 5, n, n], ""));
    },
  );

  /** Kept by the page that is live on main today: its copy, the club's card beside it, and its memory, a list of whole cards. */
  const leftByTheOldPage = async () => {
    await starts(d);
    await shut();
    phone.kept.set(pendingKey("s1", "ben"), JSON.stringify(["H6", n, n, n]));
    phone.kept.set(clubHeldKey("s1", "ben"), JSON.stringify(["H4", n, n, n]));
    phone.kept.set(unansweredKey("s1", "ben"), JSON.stringify([cardRevision([6, n, n, n])]));
    opened = club.carried.length;
    await backTo(d.screen());
  };
  it("N10, a copy the page before this one left: nothing is sent, and the hole is named", async () => {
    await leftByTheOldPage();
    await quiet();
    expect({ sent: sent(), ...ends(another(d, "1 (6)")) }).toEqual({ sent: [], ...right([4, n, n, n], [4, n, n, n], another(d, "1 (6)")) });
  });

  it("N10: the 6 lands after that, and the 4 is pressed: the 4 stands", async () => {
    await leftByTheOldPage();
    club.held = [6, n, n, n]; // the old page's save, on its way until now
    await put(1, 4);
    await settle();
    expect(ends("")).toEqual(right([4, n, n, n], [4, n, n, n], ""));
  });

  it("N11: the 2nd is scored and answered while the 1st is set aside, the 6 arrives after that, and the 4 is pressed: the 4 stands", async () => {
    const six = await setAside();
    await put(2, 5);
    await settle();
    expect(club.held, "CONTROL: the 2nd is in").toEqual([4, 5, n, n]);
    await doing(six.arrive);
    // Signed in, the club compares the whole card, so the old save is refused there.
    expect(club.held[0], "CONTROL: what the late 6 did").toBe(d === PARTNER ? 6 : 4);
    await put(1, 4);
    await settle();
    expect(ends("")).toEqual(right([4, 5, n, n], [4, 5, n, n], ""));
  });

  it("N13: it lands after the page is opened again, and a 5 is pressed there: the 5 stands, at that one press", async () => {
    await lands(await setAside(), 6);
    await put(1, 5);
    await settle();
    expect(ends("")).toEqual(right([5, n, n, n], [5, n, n, n], ""));
  });

  it.each<{ as: string; from: Card }>([{ as: "the 6 that has landed", from: [6, n, n, n] }, { as: "the 4, from before it landed", from: [4, n, n, n] }])(
    "N14: the 4 is pressed, and the page is opened again before it goes, drawn with $as: the 4 goes by itself",
    async ({ from }) => {
      const six = await setAside();
      await put(1, 4);
      await lands(six, 6);
      await opensAgain(drawnFrom(from));
      await quiet();
      expect(ends("")).toEqual(right([4, n, n, n], [4, n, n, n], ""));
    },
  );

  it("U3: the page is opened a third time: still nothing is sent, and the hole is named again", async () => {
    await setAside();
    await quiet();
    await opensAgain();
    await quiet();
    expect({ sent: sent(), ...ends(another(d, "1 (6)")) }).toEqual({ sent: [], ...right([4, n, n, n], [4, n, n, n], another(d, "1 (6)")) });
  });

  it("U3: the page is opened a third time and drawn with the 6: it is shown, and nothing is sent or named", async () => {
    await lands(await setAside(), 6);
    await opensAgain();
    await quiet();
    expect({ sent: sent(), ...ends("") }).toEqual({ sent: [], ...right([6, n, n, n], [6, n, n, n], "") });
  });

  it("U5: somebody else's 7 comes back with the 2nd: it is taken, said in the note's place, and the note is gone", async () => {
    await setAside();
    club.held = [7, n, n, n];
    await put(2, 5);
    await settle();
    expect({ ...ends(""), said: told("Hole 1 is now 7") }).toEqual({ ...right([7, 5, n, n], [7, 5, n, n], ""), said: "Hole 1 is now 7" });
  });

  it("U6: two scores set aside are named in one sentence, and the one not pressed stays named", async () => {
    await starts(d, [4, n, 4, n]);
    await unheard([1, 6], [3, 7]);
    await opensAgain();
    expect(told(another(d, "1 (6), 3 (7)")), "CONTROL: both are named").toBe(another(d, "1 (6), 3 (7)"));
    await put(1, 5);
    await settle();
    expect(ends(another(d, "3 (7)"))).toEqual(right([5, n, 4, n], [5, n, 4, n], another(d, "3 (7)")));
  });

  it("U6: several scores were sent for one hole, and the copy has the first: the copy's is named", async () => {
    await starts(d);
    await shut();
    phone.kept.set(pendingKey("s1", "ben"), JSON.stringify(["H6", n, n, n]));
    phone.kept.set(clubHeldKey("s1", "ben"), JSON.stringify(["H4", n, n, n]));
    phone.kept.set(unansweredKey("s1", "ben"), JSON.stringify([[0, ["H6", "H7"]]]));
    await backTo(d.screen());
    expect(told(another(d, "1 (6)"))).toBe(another(d, "1 (6)"));
  });
});

describe.each(FOUR)("a hole cleared, and the answer never heard, $name", (d) => {
  /** The club's 4 is cleared here, nobody answers, and the page is opened again on the 4. */
  const setAside = async (held: Card = [4, n, n, n]) => {
    await starts(d, held);
    const blank = await unheard([1, n]);
    await opensAgain();
    expect(screen(), "CONTROL: the club's 4 is shown").toEqual(held);
    return blank;
  };

  it("N7a: it never landed: nothing is sent, nobody is asked, and the hole is named", async () => {
    await setAside();
    await quiet();
    expect({ sent: sent(), ...ends(cleared(d, 1)) }).toEqual({ sent: [], ...right([4, n, n, n], [4, n, n, n], cleared(d, 1)) });
  });

  it("N7a, and it is cleared again: it is blank at the club and here, and nothing is named", async () => {
    await setAside();
    await put(1, n);
    await settle();
    expect(ends("")).toEqual(right([n, n, n, n], [n, n, n, n], ""));
  });

  it("N7b: it lands after the page is drawn: nothing is sent before a press, and the club stays blank", async () => {
    await lands(await setAside(), n);
    await quiet();
    expect({ sent: sent(), ...ends(cleared(d, 1)) }).toEqual({ sent: [], ...right([n, n, n, n], [4, n, n, n], cleared(d, 1)) });
  });

  it("N7b, and then the 2nd is scored: the 1st comes on to the card blank, and is said", async () => {
    await lands(await setAside(), n);
    await quiet();
    await put(2, 5);
    await settle();
    expect({ ...ends(""), said: told("Hole 1 is now blank") }).toEqual({ ...right([n, 5, n, n], [n, 5, n, n], ""), said: "Hole 1 is now blank" });
  });

  it.each<{ the: string; v: number; landed: boolean; row: string }>([
    { row: "N7c", the: "club's 4", v: 4, landed: true },
    { row: "U1", the: "club's 4", v: 4, landed: false },
    { row: "U7", the: "score 5", v: 5, landed: true },
    { row: "U1", the: "score 5", v: 5, landed: false },
  ])("$row: the $the is pressed on it, and the clear has landed: $landed: what was pressed stands, and nobody is asked", async ({ v, landed }) => {
    const blank = await setAside();
    if (landed) await lands(blank, n);
    await put(1, v);
    await settle();
    expect(ends("")).toEqual(right([v, n, n, n], [v, n, n, n], ""));
  });

  it("N7d: an unsent 2nd is in the same copy, and the clear lands before that goes: the 2nd goes by itself, the 1st does not", async () => {
    await starts(d);
    const blank = await unheard([1, n]);
    await put(2, 5);
    await opensAgain();
    expect(screen(), "CONTROL: the 2nd is back on the card").toEqual([4, 5, n, n]);
    await lands(blank, n);
    await quiet();
    expect(ends("")).toEqual(right([n, 5, n, n], [n, 5, n, n], ""));
  });

  it("U1: the page is drawn blank, for it had landed: nothing is sent or named", async () => {
    await starts(d);
    await lands(await unheard([1, n]), n);
    await opensAgain();
    await quiet();
    expect({ sent: sent(), ...ends("") }).toEqual({ sent: [], ...right([n, n, n, n], [n, n, n, n], "") });
  });

  it("U1: the page is drawn with somebody else's 7: nothing is sent, the 7 stays, and the hole is named", async () => {
    await starts(d);
    await unheard([1, n]);
    club.held = [7, n, n, n];
    await opensAgain();
    await quiet();
    expect({ sent: sent(), ...ends(cleared(d, 1)) }).toEqual({ sent: [], ...right([7, n, n, n], [7, n, n, n], cleared(d, 1)) });
  });

  it("U1, CONTROL: an old copy does not say what the club had: its blank means nothing, and its 2nd goes", async () => {
    await starts(d);
    await shut();
    phone.kept.set(pendingKey("s1", keeps(d)), JSON.stringify([n, "H5", n, n]));
    await backTo(d.screen());
    await quiet();
    expect(ends("")).toEqual(right([4, 5, n, n], [4, 5, n, n], ""));
  });

  it("U2: the clear was refused in words: as if it had not been heard of, nothing is sent and the hole is named", async () => {
    await starts(d);
    await refusedInWords(1, n);
    await opensAgain();
    await quiet();
    expect({ sent: sent(), ...ends(cleared(d, 1)) }).toEqual({ sent: [], ...right([4, n, n, n], [4, n, n, n], cleared(d, 1)) });
  });

  it("U3: the page is opened a third time: still nothing is sent, and the hole is named again", async () => {
    await setAside();
    await quiet();
    await opensAgain();
    await quiet();
    expect({ sent: sent(), ...ends(cleared(d, 1)) }).toEqual({ sent: [], ...right([4, n, n, n], [4, n, n, n], cleared(d, 1)) });
  });

  it("U3: it lands, and the page is opened a third time and drawn blank: nothing is sent or named", async () => {
    await lands(await setAside(), n);
    await opensAgain();
    await quiet();
    expect({ sent: sent(), ...ends("") }).toEqual({ sent: [], ...right([n, n, n, n], [n, n, n, n], "") });
  });

  it("U6: two holes cleared are named in one sentence, and the one not pressed stays named", async () => {
    await starts(d, [4, n, 4, n]);
    await unheard([1, n], [3, n]);
    await opensAgain();
    const both = told(cleared(d, 1, 3));
    await put(1, 5);
    await settle();
    expect({ both, ...ends(cleared(d, 3)) }).toEqual({ both: cleared(d, 1, 3), ...right([5, n, 4, n], [5, n, 4, n], cleared(d, 3)) });
  });

  it("N15c: the card has been signed since: nothing is sent, so the signature stays, and the hole is named", async () => {
    await starts(d, [4, 4, 4, 4]);
    await unheard([1, n]);
    await opensAgain(d.signed!());
    await quiet();
    expect({ sent: sent(), ...ends(cleared(d, 1)) }).toEqual({ sent: [], ...right([4, 4, 4, 4], [4, 4, 4, 4], cleared(d, 1)) });
  });
});

describe.each(FOUR)("a score refused in words, and the page opened again, $name", (d) => {
  it(partners(d) ? "U2: set aside and named, and nothing is sent" : "U2: the player is asked, with the score on the card", async () => {
    await starts(d);
    await refusedInWords(1, 6);
    await opensAgain();
    await quiet();
    if (partners(d)) expect({ sent: sent(), ...ends(another(d, "1 (6)")) }).toEqual({ sent: [], ...right([4, n, n, n], [4, n, n, n], another(d, "1 (6)")) });
    else expect(ends("")).toEqual({ ...right([4, n, n, n], [6, n, n, n], ""), asked: true });
  });

  it("U2: the club had the hole blank, then and now: it goes by itself", async () => {
    await starts(d, [n, 4, n, n]);
    await refusedInWords(1, 6);
    await opensAgain();
    await quiet();
    expect(ends("")).toEqual(right([6, 4, n, n], [6, 4, n, n], ""));
  });
});

describe.each(FOUR)("a score remembered as sent, and no copy of the card beside it, $name", (d) => {
  it.each<{ the: string; v: Cell }>([{ the: "a 4", v: 4 }, { the: "somebody else's 7", v: 7 }, { the: "nothing", v: n }])(
    "N9: the club has $the there: the hole is named as the page opens, and nothing is sent",
    async ({ v }) => {
      await remembers(d, SIX, [v, n, n, n]);
      const first = told(another(d, "1 (6)"));
      await quiet();
      expect({ first, sent: sent(), ...ends(another(d, "1 (6)")) }).toEqual({
        first: another(d, "1 (6)"), sent: [], ...right([v, n, n, n], [v, n, n, n], another(d, "1 (6)")),
      });
    },
  );

  it("N9: then the 2nd is scored: the 1st is no part of that save", async () => {
    await remembers(d, SIX, [4, n, n, n]);
    await put(2, 5);
    await settle();
    // By what was read: hole 1 goes as it was read. By revision the whole card goes, and hole 1 is the club's 4 on it.
    const withHole1 = club.carried.slice(opened).filter((s) => s.card[0] !== (s.read ? s.read[0] : 4));
    expect({ withHole1, club: club.held, screen: screen() }).toEqual({ withHole1: [], club: [4, 5, n, n], screen: [4, 5, n, n] });
  });

  it("N9: the 6 lands before the 2nd goes: the 6 stays, and is said", async () => {
    await remembers(d, SIX, [4, n, n, n]);
    club.held = [6, n, n, n];
    await put(2, 5);
    await settle();
    expect({ ...ends(""), said: told("Hole 1 is now 6") }).toEqual({ ...right([6, 5, n, n], [6, 5, n, n], ""), said: "Hole 1 is now 6" });
  });

  it("U4: what is remembered is a blank: named as cleared", async () => {
    await remembers(d, EMPTIED, [4, n, n, n]);
    await quiet();
    expect({ sent: sent(), ...ends(cleared(d, 1)) }).toEqual({ sent: [], ...right([4, n, n, n], [4, n, n, n], cleared(d, 1)) });
  });

  it("U4: the card is signed: named all the same, and nothing is sent", async () => {
    await remembers(d, SIX, [4, 4, 4, 4], d.signed!);
    await quiet();
    expect({ sent: sent(), ...ends(another(d, "1 (6)")) }).toEqual({ sent: [], ...right([4, 4, 4, 4], [4, 4, 4, 4], another(d, "1 (6)")) });
  });

  it("U4: the club has the 6: nothing is sent or named, then or after the club has put a 4 there", async () => {
    await remembers(d, SIX, [6, n, n, n]);
    await quiet();
    expect({ sent: sent(), ...ends("") }).toEqual({ sent: [], ...right([6, n, n, n], [6, n, n, n], "") });
    club.held = [4, n, n, n];
    await opensAgain();
    await quiet();
    expect({ sent: sent(), ...ends("") }).toEqual({ sent: [], ...right([4, n, n, n], [4, n, n, n], "") });
  });

  it("U6: two scores were sent for the hole: the last is named", async () => {
    await remembers(d, [[0, ["H6", "H7"]]], [4, n, n, n]);
    expect(told(another(d, "1 (7)"))).toBe(another(d, "1 (7)"));
  });

  it("U6: a score on one hole and a clear on another: the score is named first, then the clear", async () => {
    await remembers(d, [[0, ["H6"]], [2, [null]]], [4, n, 4, n]);
    const [score, clear] = [another(d, "1 (6)"), cleared(d, 3)];
    expect(told(`${score} ${clear}`)).toBe(`${score} ${clear}`);
  });
});

describe.each(FOUR)("the note and the mark beside a hole set aside, $name", (d) => {
  const note = partners(d) ? another(d, "1 (6)") : cleared(d, 1);
  /** A partner's 6, or the player's own hole cleared: each is set aside where the club still has its 4. */
  const setAside = async () => {
    await starts(d);
    await unheard([1, partners(d) ? 6 : n]);
    await opensAgain();
  };
  const atHole1 = () => ({ mark: drawn.pages[0].sync?.[0], unsent: partnersHoldUnsent("s1", [keeps(d)], (k) => phone.kept.get(k) ?? null) });

  it("N12: the hole reads \"Sent\" as the page opens, and the card is not counted as unsent", async () => {
    await setAside();
    expect(atHole1()).toEqual({ mark: "sent", unsent: false });
  });

  it("N12: the 2nd is scored and answered: the 1st is still named, reads \"Sent\", and is not counted as unsent", async () => {
    await setAside();
    await put(2, 5);
    await settle();
    expect({ ...atHole1(), ...ends(note) }).toEqual({ mark: "sent", unsent: false, ...right([4, 5, n, n], [4, 5, n, n], note) });
  });

  it("N12: the 1st is pressed: it is named no more", async () => {
    await setAside();
    await put(2, 5);
    await settle();
    await put(1, 3);
    await settle();
    expect({ ...atHole1(), ...ends("") }).toEqual({ mark: "sent", unsent: false, ...right([3, 5, n, n], [3, 5, n, n], "") });
  });
});

describe.each(OWN)("signing, with a hole set aside, $name", (d) => {
  const CERTIFY = /Certify my card/;
  const setAside = async () => {
    await starts(d, [4, 4, 4, 4]);
    const blank = await unheard([1, n]);
    await opensAgain();
    expect(screen(), "CONTROL: the card is whole again").toEqual([4, 4, 4, 4]);
    return blank;
  };

  it("N15a: the clear lands, and Certify is pressed: nothing is signed, and the hole comes on blank and is said", async () => {
    await lands(await setAside(), n);
    await press(CERTIFY);
    await settle();
    expect({ signed: club.signed.length, club: club.held, screen: screen(), said: told("Hole 1 is now blank") }).toEqual({
      signed: 0, club: [n, 4, 4, 4], screen: [n, 4, 4, 4], said: "Hole 1 is now blank",
    });
  });

  it("N15b: the clear never lands, and Certify is pressed: the card is signed with the 4, and nothing is named, then or later", async () => {
    await setAside();
    await press(CERTIFY);
    await settle();
    expect({ signed: club.signed.length, ...ends("") }).toEqual({ signed: 1, ...right([4, 4, 4, 4], [4, 4, 4, 4], "") });
    await opensAgain(d.signed!());
    await quiet();
    expect({ sent: sent(), ...ends("") }).toEqual({ sent: [], ...right([4, 4, 4, 4], [4, 4, 4, 4], "") });
  });

  it("U5: somebody else's 7 comes back with the 2nd: it is taken and said, nobody is asked, and the note is gone", async () => {
    await starts(d);
    await unheard([1, n]);
    await opensAgain();
    club.held = [7, n, n, n];
    await put(2, 5);
    await settle();
    expect({ ...ends(""), said: told("Hole 1 is now 7") }).toEqual({ ...right([7, 5, n, n], [7, 5, n, n], ""), said: "Hole 1 is now 7" });
  });

  /** What the chooser's table has a row for. */
  const askedAbout = () => phone.box.all().filter((x) => x.nodeName === "TH" && /par/.test(x.textContent)).map((x) => x.textContent);
  it.each([{ answer: "Keep mine", second: 5 }, { answer: "Use theirs", second: 4 }])(
    "U1: a question about the 2nd is answered \"$answer\": the cleared 1st is no part of it, is not sent, and stays named",
    async ({ answer, second }) => {
      await starts(d, [4, 4, n, n]);
      await unheard([1, n], [2, 5]);
      await opensAgain();
      await quiet();
      expect(askedAbout(), "the 2nd, and only the 2nd, is asked about").toEqual(["2par 4"]);
      await press(answer === "Use theirs" ? /^(Use theirs|Discard them)$/ : /^(Keep mine|Send these holes)$/);
      await settle();
      expect(ends(cleared(d, 1))).toEqual(right([4, second, n, n], [4, second, n, n], cleared(d, 1)));
    },
  );

  it("U3: another score, and the question not answered: opened a third time, the player is asked again", async () => {
    await starts(d);
    await unheard([1, 6]);
    await opensAgain();
    await quiet();
    const asked = [asking()];
    await opensAgain();
    await quiet();
    asked.push(asking());
    expect({ asked, club: club.held, screen: screen() }).toEqual({ asked: [true, true], club: [4, n, n, n], screen: [6, n, n, n] });
  });
});

/**
 * A CARD ALREADY SIGNED TAKES NOTHING FROM THE PHONE WITHOUT ASKING (Rule 3.3b). Nothing is sent so as to be asked: the page asks,
 * the certified card first, and this phone's score goes in only once the player has opened the card.
 */
const THEIRS = "Keep the certified card";
const MINE = "Change my card";
const whole: Card = [4, 4, 4, 4];
/** Signed, and the club's figures say nothing of how each hole was finished. By round code the card is drawn so already. */
const signedUnmarked = (d: Door) => (d === MY_CARD ? mySignedCardUnmarked() : d.signed!());
describe.each(OWN)("a score put back, nobody answered, and the card signed since, $name", (d) => {
  const now = () => ({ sent: sent(), club: [...club.held], screen: screen(), asked: asking() });
  const opensSigned = async () => {
    await opensAgain(d.signed!());
    await quiet();
  };
  /** A 5 goes and lands, the 4 is put back and does not, and neither is heard of. Then the card is signed, at the club's `held`. */
  const signedOver = async (held: Card) => {
    await starts(d, whole);
    await lands(await unheard([1, 5]), 5);
    await unheard([1, 4]);
    club.held = [...held];
    await opensSigned();
  };
  const five: Card = [5, 4, 4, 4];

  it("M1: the club has the 5 this phone sent: nothing is sent, the signed 5 stays, and the player is asked with their 4 on the card", async () => {
    await signedOver(five);
    expect(now()).toEqual({ sent: [], club: five, screen: whole, asked: true });
  });

  it("M1, and the committee has changed the 3rd as well: nothing is sent, theirs stays, and the player is asked", async () => {
    await signedOver([5, 4, 7, 4]);
    const { screen: shown, ...rest } = now();
    expect({ ...rest, hole1: shown[0] }).toEqual({ sent: [], club: [5, 4, 7, 4], hole1: 4, asked: true });
  });

  it("M1, not answered, and the page is opened a third time: nothing is sent, and the player is asked again", async () => {
    await signedOver(five);
    await opensSigned();
    expect(now()).toEqual({ sent: [], club: five, screen: whole, asked: true });
  });

  it("M1, \"Change my card\": the card is opened, and the 4 goes, and stands", async () => {
    await signedOver(five);
    await press(MINE);
    await settle();
    const { club: held, screen: shown, asked } = now();
    expect({ held, shown, asked }).toEqual({ held: whole, shown: whole, asked: false });
  });

  it("M1, the certified card is kept: the 5 stays, and nothing is sent or named, then or the next time the page is opened", async () => {
    await signedOver(five);
    await press(THEIRS);
    await settle();
    expect(now()).toEqual({ sent: [], club: five, screen: five, asked: false });
    await opensSigned();
    expect({ sent: sent(), ...ends("") }).toEqual({ sent: [], ...right(five, five, "") });
  });

  it("M1, the second way in: a 6, the 4 again and a 6, none of them landed, and the certified card is kept: the club's 4 stays, and nothing is sent, then or later", async () => {
    await starts(d, whole);
    for (const v of [6, 4, 6]) await unheard([1, v]);
    await opensSigned();
    expect(now(), "CONTROL: asked, with the 6 on the card").toEqual({ sent: [], club: whole, screen: [6, 4, 4, 4], asked: true });
    await press(THEIRS);
    await settle();
    expect(now()).toEqual({ sent: [], club: whole, screen: whole, asked: false });
    await opensSigned();
    expect({ sent: sent(), ...ends("") }).toEqual({ sent: [], ...right(whole, whole, "") });
  });

  it("M1, the certified card is kept, and the 2nd was pressed at the club's own figure: nothing is sent", async () => {
    await starts(d, whole);
    await lands(await unheard([1, 5], [2, 4]), 5);
    await unheard([1, 4]);
    await opensAgain(signedUnmarked(d));
    await quiet();
    expect(asking(), "CONTROL: the 1st is asked about").toBe(true);
    await press(THEIRS);
    await settle();
    expect({ sent: sent(), club: [...club.held] }).toEqual({ sent: [], club: five });
  });

  it("S1, and the club's card says nothing of how a hole was finished: nothing is sent, then and the next time", async () => {
    await starts(d, whole);
    await unheard([1, 5]);
    await put(1, 4);
    for (const time of ["first", "second"]) {
      await opensAgain(signedUnmarked(d));
      await quiet();
      expect({ time, sent: sent(), ...ends("") }).toEqual({ time, sent: [], ...right(whole, whole, "") });
    }
  });
});

describe.each(FOUR)("a score put back to the club's own, and the card signed since, $name", (d) => {
  it("S1: the 5 never landed: nothing is sent or named, and the hole reads \"Sent\", then and the next time the page is opened", async () => {
    await starts(d, whole);
    await unheard([1, 5]);
    await put(1, 4);
    for (const time of ["first", "second"]) {
      await opensAgain(d.signed!());
      await quiet();
      expect({ time, sent: sent(), mark: drawn.pages[0].sync?.[0], ...ends("") }).toEqual({ time, sent: [], mark: "sent", ...right(whole, whole, "") });
    }
  });
});

describe.each(FOUR)("the card forgotten on this phone while the page that was left is still sending, $name", (d) => {
  it("what that page goes on to send is not remembered, and the page opened again sends and names nothing", async () => {
    await starts(d);
    await put(1, 5);
    const first = await nextOut();
    await put(2, 5);
    await shut();
    forgetUnsent("s1", [keeps(d)]);
    await doing(first.answer);
    const behind = await nextOut();
    expect(club.carried.at(-1)?.card, "CONTROL: the 2nd left behind the 1st, from the page that was left").toEqual([5, 5, n, n]);
    await doing(behind.lose);
    expect(phone.kept.has(unansweredKey("s1", keeps(d))), "nothing is remembered as sent").toBe(false);
    // Its last try, 0.6 seconds after the press. A page that was left may still make it: it is the last hole's only one where the
    // save before was lost. After a hand-over the club refuses it (`mayKeep`); here it is lost, so that all it had is over.
    await wait(1_000);
    await loseAll();
    expect(out(), "CONTROL: the page that was left has nothing more to send").toEqual([]);
    expect(phone.kept.has(unansweredKey("s1", keeps(d))), "nothing is remembered as sent").toBe(false);
    await opensAgain();
    await quiet();
    expect({ sent: sent(), ...ends("") }).toEqual({ sent: [], ...right([5, n, n, n], [5, n, n, n], "") });
  });
});

describe("by round code only", () => {
  it("\"Try saving again\" is no press on a hole set aside: the clear that landed stays, and is said", async () => {
    await starts(ROUND_CODE);
    const blank = await unheard([1, n]);
    await opensAgain();
    await lands(blank, n);
    await put(2, 5);
    const save = await nextOut();
    await doing(() => save.refuse("Not now, says the club."));
    await press("Try saving again");
    await settle();
    expect({ ...ends(""), said: told("Hole 1 is now blank") }).toEqual({ ...right([n, 5, n, n], [n, 5, n, n], ""), said: "Hole 1 is now blank" });
  });

  /** Ann keeps the group's cards; `epoch` moves on each time they go to another phone. */
  const keeping = (epoch: number) =>
    byRoundCode({ group: { title: "Group 1", me: "ann", members: [{ id: "ann", name: "Ann Zz" }, { id: "ben", name: "Ben Zz" }], keeperId: "ann", keeperName: "Ann Zz", epoch } });
  it("N9's twin: the group's card went to another phone and came back: what was left unsent is not sent and not named", async () => {
    await starts(ROUND_CODE);
    await opensAgain(keeping(1));
    await unheard([1, 6]);
    club.marked = () => ({ ok: false, error: "Ben Zz keeps this card now.", keptBy: "Ben Zz" });
    await put(2, 5);
    await doing((await nextOut()).answer);
    await settle();
    expect(phone.kept.has(pendingKey("s1", "ann")), "CONTROL: the copy is gone with the card").toBe(false);
    club.marked = null;
    await opensAgain(keeping(3));
    await quiet();
    expect({ sent: sent(), ...ends("") }).toEqual({ sent: [], ...right([4, n, n, n], [4, n, n, n], "") });
  });

  it("N9's twin: what a phone forgets when the card moves is all of it, the scores remembered as sent included", () => {
    for (const who of ["ann", "ben"]) {
      phone.kept.set(pendingKey("s1", who), JSON.stringify(["H6", n, n, n]));
      phone.kept.set(clubHeldKey("s1", who), JSON.stringify(["H4", n, n, n]));
      phone.kept.set(unansweredKey("s1", who), JSON.stringify(SIX));
    }
    forgetUnsent("s1", ["ann", "ben"]);
    expect([...phone.kept.keys()]).toEqual([]);
  });
});

/**
 * THE DOORS THAT DO NOT SET A HOLE ASIDE: a match, and Score entry. A cleared hole is back on the card as a blank. Where the screen
 * saves by itself it goes by itself, over the score it was cleared from and no other; where there is a Save button it waits for it.
 */
describe.each([TAPPED, MATCH_CARD, SIDE_CARD, DESK_CASUAL, DESK_SIDE])("CONTROL, a hole cleared and unheard where the screen saves by itself, $name", (d) => {
  it.each(["as it was", "blank"] as const)("U1: the club is %s: the hole ends blank, and nobody is asked", async (as) => {
    await starts(d, [d.mine, n, n, n]);
    const blank = await unheard([1, n]);
    if (as === "blank") await lands(blank, n);
    await opensAgain();
    expect(screen()[0], "CONTROL: the blank is on the card").toBe(n);
    await settle();
    await settle();
    expect({ club: club.held, screen: screen(), asked: asking() }).toEqual({ club: [n, n, n, n], screen: [n, n, n, n], asked: false });
  });

  it("U1: somebody else has scored it since: the person is asked, and theirs stays", async () => {
    await starts(d, [d.mine, n, n, n]);
    await unheard([1, n]);
    club.held = [d.third, n, n, n];
    await opensAgain();
    await settle();
    await settle();
    expect({ club: club.held, asked: asking() }).toEqual({ club: [d.third, n, n, n], asked: true });
  });
});

describe.each([DESK_SAVED, TEAM])("CONTROL, a hole cleared and unheard where there is a Save button, $name", (d) => {
  const leftUnsaved = async (then: Cell) => {
    await starts(d);
    await enter(1, n);
    const save = await nextOut();
    await doing(save.lose);
    club.held = [then, n, n, n];
    await opensAgain();
    await settle();
    await settle();
  };

  it("U1: nothing goes by itself, the blank is shown as not saved yet, and it goes with the next Save", async () => {
    await leftUnsaved(4);
    expect({ sent: sent(), club: club.held, screen: screen(), said: told("Not saved yet") }).toEqual({
      sent: [], club: [4, n, n, n], screen: [n, n, n, n], said: "Not saved yet",
    });
    await enter(2, 5);
    await settle();
    expect({ club: club.held, screen: screen(), asked: asking() }).toEqual({ club: [n, 5, n, n], screen: [n, 5, n, n], asked: false });
  });

  it("U1: it had landed: there is nothing to send, and nothing is called not saved", async () => {
    await leftUnsaved(n);
    expect({ sent: sent(), screen: screen(), waits: /not saved yet/i.test(says()) }).toEqual({ sent: [], screen: [n, n, n, n], waits: false });
  });

  it("U1: somebody else has scored it since: nothing goes by itself, and the person is asked at the next Save", async () => {
    await leftUnsaved(7);
    expect({ sent: sent(), club: club.held }).toEqual({ sent: [], club: [7, n, n, n] });
    await enter(2, 5);
    await settle();
    expect({ hole1: club.held[0], asked: asking() }).toEqual({ hole1: 7, asked: true });
  });
});
