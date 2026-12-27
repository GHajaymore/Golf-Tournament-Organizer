import { describe, expect, it, vi } from "vitest";
// First, before any screen: the stand-ins are there.
import { aFreshPhoneForEachRow, asking, backTo, club, doing, end, n, named, nextOut, open, out, press, put, reload, says, screen, secondOut, settle, shut, wait, type Card, type Door, type Save as OnItsWay } from "./lost-score-doors";
import { aClubThatReadsTheOrder, certifiedAtTheClub, flaggedAtTheClub, FROM_BEFORE, judged, MY_CARD_IN_ORDER, ROUND_CODE_IN_ORDER, row, theClubPuts } from "./ordered-doors";
import { answeredAs } from "./answered-as";
import { CARD_CHANGED_BEFORE_SIGNING, CERTIFIED_LINE, certificateAfter } from "@/lib/domain/card-approval";
import { openPage, pressesOnACard } from "@/lib/domain/page-presses";
import { cleanSaveFrom, judgeSave, readSends, sendsAfter, type Page, type SaveFrom } from "@/lib/domain/save-order";

/**
 * A CERTIFICATE IS A PRESS ON EVERY HOLE (the ruling on a signed card, 26 Dec 2026). Rule 3.3b: the player says these hole
 * scores are right. So what was pressed before it and lands after it goes over nothing, what somebody else read before it is asked
 * about, and no save of anybody's changes the card. The player's own next score goes in once they have pressed Change my card: in
 * slice 1 it came in by itself and took the certificate off. `change-my-card` has the button's own rows.
 *
 * And a certificate is for the card the player was shown: where the club's card is another one by then, nothing is signed, and the
 * club's card is put in front of them.
 *
 * `a-certificate-is-a-press-on-every-hole.audit` asks it of real rows; case 4, a page left on a certified card, is in
 * `the-clubs-figure-is-chosen` too. Four holes, par 4, every one a 4 unless a row says so.
 */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
const { stampsOfTheWhole } = await import("@/lib/services/save-order");

/* ── the rule, over one hole ──────────────────────────────────────────── */

type Score = number | null;
type Act = Score | "certify";
/** One save of a page, as it was made: the presses in it are all of that page's up to then. */
type Save = { card: Score[]; read: Score[]; from: SaveFrom | undefined; presses: number };

/** One hole at the club, a 4, on a card written before the club kept any order: the app's own rule, and the app's own stamps of a certificate. */
function oneHoleAtTheClub() {
  const at = { held: [4] as Score[], writeNo: 3, sends: readSends("", 1), certified: false };
  const certificate = (changed: boolean, says: "open" | null, staff: boolean) =>
    certificateAfter({ status: at.certified ? "certified" : "entered", signed: at.certified, signs: true, changed, says, staff, opens: "approval" });
  /** Certify, and Change my card after it: each a press on the whole card. */
  const pressedWhole = (certified: boolean): void => {
    const { sends, writeNo } = stampsOfTheWhole({ writeNo: at.writeNo, sends: at.sends, before: at.held });
    Object.assign(at, { sends: readSends(sends, 1), writeNo: at.writeNo + writeNo.increment, certified });
  };
  return {
    at,
    /** Taken, or put to whoever sent it: a hole somebody else has written, or any hole of a certified card. */
    takes(who: string, save: Save): boolean {
      const from = cleanSaveFrom(save.from, 1);
      if (typeof from === "string") throw new Error("CONTROL: every save here says its order");
      const page: Page = { key: `${who}.${from.p}`, seen: from.seen, n: from.n };
      const verdict = judgeSave({ page, writeNo: at.writeNo, sends: at.sends, sent: save.card, stored: at.held, read: save.read });
      if (!verdict.ok) return false;
      if (certificate(verdict.write.length > 0, null, who === "desk") === "refused") return false;
      const after = at.held.map((v, i) => (verdict.write.includes(i) ? (save.card[i] ?? null) : v));
      at.sends = sendsAfter({ sends: at.sends, no: at.writeNo + 1, before: at.held, after, page, took: verdict.took, whole: false });
      if (verdict.write.length > 0) at.writeNo += 1;
      at.held = after;
      return true;
    },
    certifies: (): void => pressedWhole(true),
    /** Change my card. */
    opens(): void {
      if (certificate(false, "open", false) !== "off") throw new Error("CONTROL: a certified card opens");
      pressedWhole(false);
    },
  };
}

/**
 * THE CLUB, WORKED BY HAND: it holds the newest of the player's presses it has been told of, whatever order they came in; it is
 * certified until the player opens it; and somebody else's score is asked about where the card is certified, or where the figure moved, or
 * the card was certified or opened, after they read it.
 */
function byHand(first: Score) {
  let newest = 0;
  const now = { figure: first, certified: false, moves: 0 };
  return {
    now,
    hears(nth: number, figure: Score) {
      if (nth <= newest) return;
      newest = nth;
      if (figure !== now.figure) Object.assign(now, { figure, moves: now.moves + 1 });
    },
    certified: (certified: boolean) => void Object.assign(now, { certified, moves: now.moves + 1 }),
  };
}

/** The player's `acts` on their one hole: a score on a certified card is entered once they have opened it. The save of act `held` is not heard of, and lands after act `lands`. The desk reads after act `deskReads`, and its 6 lands last. */
function walk(acts: readonly Act[], held: number, lands: number, deskReads: number): string {
  const at = oneHoleAtTheClub();
  const hand = byHand(4);
  const player = pressesOnACard<Score>({ holes: 1, writeNo: at.at.writeNo, same: Object.is, page: openPage() });
  const pressed: Score[] = [];
  let [shown, heard]: [Score, Score] = [4, 4];
  let late: Save | null = null;
  let desk: { save: Save; moves: number } | null = null;
  let asked = false;
  const made = (): Save => ({ card: [shown], read: [heard], from: player.orderOf([shown]), presses: pressed.length });
  const arrives = (save: Save, answered: boolean): void => {
    const ok = at.takes("ann", save);
    asked ||= !ok;
    hand.hears(save.presses, save.card[0]);
    if (!answered) return;
    player.answered(save.from, answeredAs(ok, at.at.writeNo));
    heard = at.at.held[0];
  };
  const deskOpens = (): void => {
    const page = pressesOnACard<Score>({ holes: 1, writeNo: at.at.writeNo, same: Object.is, page: openPage() });
    page.pressed(0, 6);
    desk = { save: { card: [6], read: [...at.at.held], from: page.orderOf([6]), presses: 1 }, moves: hand.now.moves };
  };
  if (deskReads < 0) deskOpens();
  acts.forEach((act, i) => {
    if (act === "certify") {
      // A certified card has no Certify button.
      if (hand.now.certified) return;
      // Certify sends the card on the screen first, and signs what the club answers with.
      if (pressed.length > 0) arrives(made(), true);
      at.certifies();
      hand.certified(true);
      player.answered(undefined, answeredAs(false, at.at.writeNo));
    } else {
      if (hand.now.certified) {
        at.opens();
        hand.certified(false);
        player.answered(undefined, answeredAs(true, at.at.writeNo));
      }
      pressed.push(act);
      shown = act;
      player.pressed(0, act);
      if (i === held) late = made();
      else arrives(made(), true);
    }
    if (i === lands && late) arrives(late, false);
    if (i === deskReads) deskOpens();
  });
  const says = (what: { figure: Score; certified: boolean }, isAsked: boolean) => `${what.figure ?? "blank"}${what.certified ? ", certified" : ""}${isAsked ? ", and the player was asked about their own card" : ""}`;
  const [is, should] = [says({ figure: at.at.held[0], certified: at.at.certified }, asked), says(hand.now, false)];
  const story = `${acts.map((a) => a ?? "clear").join(" ")}; save ${held + 1} lands after ${lands + 1}`;
  if (is !== should) return `${story}: ${is}, and it should be ${should}`;
  const theirs = desk as { save: Save; moves: number } | null;
  if (!theirs) return "";
  const taken = at.takes("desk", theirs.save);
  return taken === (theirs.moves === hand.now.moves && !hand.now.certified) ? "" : `${story}; the desk read after ${deskReads + 1}: its 6 was ${taken ? "written" : "asked about"}`;
}

describe("the rule: every order of a player's presses, certificates and clears on one hole", () => {
  const ACTS: Act[] = [5, 4, n, "certify"];
  const every = (length: number): Act[][] => (length === 0 ? [[]] : every(length - 1).flatMap((acts) => ACTS.map((act) => [...acts, act])));

  it("the newest press stands, a certificate stays until its player opens the card, and somebody else's score is asked about where the card is certified, or where anything came after they read it", () => {
    const wrong: string[] = [];
    let walked = 0;
    for (const acts of every(4)) {
      for (let deskReads = -1; deskReads < acts.length; deskReads += 1) {
        // Nothing late, and then each save in turn, landing after each act from its own on.
        const lates = [[-1, -1], ...acts.flatMap((act, held) => (act === "certify" ? [] : acts.flatMap((_, lands) => (lands >= held ? [[held, lands]] : []))))];
        for (const [held, lands] of lates) {
          walked += 1;
          const is = walk(acts, held, lands, deskReads);
          if (is) wrong.push(is);
        }
      }
    }
    expect(walked, "CONTROL: they were walked").toBeGreaterThan(5_000);
    expect({ wrong: wrong.length, first: wrong.slice(0, 5) }).toEqual({ wrong: 0, first: [] });
  });

  it("CONTROL: the same walk by hand: 5 held up, 4 pressed and certified, and the 5 lands: 4, certified; and the desk that read before it is asked", () => {
    const at = oneHoleAtTheClub();
    const ann = pressesOnACard<Score>({ holes: 1, writeNo: 3, same: Object.is, page: openPage() });
    ann.pressed(0, 5);
    const five: Save = { card: [5], read: [4], from: ann.orderOf([5]), presses: 1 };
    ann.pressed(0, 4);
    expect(at.takes("ann", { card: [4], read: [4], from: ann.orderOf([4]), presses: 2 })).toBe(true);
    const desk = pressesOnACard<Score>({ holes: 1, writeNo: at.at.writeNo, same: Object.is, page: openPage() });
    at.certifies();
    expect(at.takes("ann", five)).toBe(true);
    expect([at.at.held, at.at.certified]).toEqual([[4], true]);
    desk.pressed(0, 5);
    expect(at.takes("desk", { card: [5], read: [4], from: desk.orderOf([5]), presses: 1 }), "written over a card certified since").toBe(false);
  });
});

/* ── the phone ────────────────────────────────────────────────────────── */

const OWN = [ROUND_CODE_IN_ORDER, MY_CARD_IN_ORDER];
const WHOLE: Card = [4, 4, 4, 4];
const CERTIFY = /Certify my card/;
const MINE = /^(Keep mine|Send these holes)$/;
const CHANGE = "Change my card";
const KEEP = "Keep the certified card";
/** What the button to sign the card says. */
const badge = () => (CERTIFY.test(says()) ? "Certify my card" : /\bCertified\b/.test(says()) ? "Certified" : "neither");
const page = () => `the page says: "${says().replace(/\s+/g, " ").trim()}"`;
const ended = () => ({ ...end(), row: row.status, badge: badge() });
const certified = (card: Card) => ({ club: card, screen: card, asked: false, row: "certified", badge: "Certified" });
const notCertified = (card: Card) => ({ club: card, screen: card, asked: false, row: "entered", badge: "Certify my card" });
/** Certify is pressed, and everything that leaves is answered. */
const certify = async () => {
  await press(CERTIFY);
  await settle();
};
/** The player opens their card, and everything that leaves is answered. */
const change = async () => {
  await press(CHANGE);
  await settle();
};
/** A phone whose browser keeps nothing for the tab: a page there cannot say which of the club's scores were its own (`landedKey`). */
const keepsNothingForTheTab = () => {
  const refuses = () => {
    throw new Error("zz a blocked store");
  };
  vi.stubGlobal("sessionStorage", { getItem: refuses, setItem: refuses, removeItem: refuses });
};
const loseAll = async () => {
  for (const s of out()) await doing(s.lose);
};
/** One hole pressed, and its save reaches the club and is not answered for. After twenty seconds the phone may send another past it. */
const slowAnswer = async (hole: number, strokes: number): Promise<OnItsWay> => {
  await put(hole, strokes);
  const slow = await nextOut();
  await doing(slow.arrive);
  await wait(21_000);
  return slow;
};
/** Everything that leaves is answered but `slow`. */
const answerAllBut = async (slow: OnItsWay) => {
  for (let t = 0; t < 3_000; t += 500) {
    for (const s of out()) if (s !== slow) await doing(s.answer);
    await wait(500);
  }
};

/**
 * Case 46: each way the card comes to be certified over a 5 whose answer was lost, and whether the player is then asked about their next hole.
 * Certify signs nothing until the save before it is answered, so the page that signs has heard its own 5. `shut`: the page says that the
 * card is certified, so its next hole goes in through Change my card, whose answer brings the club's card and its number.
 */
const CERTIFIED_BY: { how: string; shut: boolean; asked: boolean; signs: () => Promise<void> }[] = [
  { how: "certified here", shut: true, asked: false, signs: certify },
  {
    how: "certified here, and the answer to Certify is lost",
    shut: false,
    asked: false,
    signs: async () => {
      club.signs = (shown) => {
        expect(certifiedAtTheClub(shown).ok, "CONTROL: signed at the club").toBe(true);
        throw new TypeError("Failed to fetch");
      };
      await certify();
    },
  },
  {
    how: "certified on a page that takes in no number and keeps nothing for the tab",
    shut: true,
    asked: false,
    signs: async () => {
      keepsNothingForTheTab();
      club.signs = (shown) => ({ ok: certifiedAtTheClub(shown).ok });
      await certify();
    },
  },
  { how: "certified on another phone of theirs", shut: false, asked: true, signs: async () => void certifiedAtTheClub() },
];

describe.each(OWN)("a player's own card is certified: $name", (d: Door) => {
  aFreshPhoneForEachRow();
  aClubThatReadsTheOrder();

  it("case 6: a 5 is held up, corrected to a 4 and certified, and the 5 lands: the 4 stands, certified", async () => {
    await open(d, WHOLE);
    await put(1, 5);
    const five = await nextOut();
    await doing(five.lose);
    await put(1, 4);
    await settle();
    await certify();
    expect(ended(), `CONTROL: certified. ${page()}`).toEqual(certified(WHOLE));
    await doing(five.arrive);
    await settle();
    expect(ended(), page()).toEqual(certified(WHOLE));
  });

  it.each(CERTIFIED_BY)("case 46: a 5 whose answer is lost, $how; the desk changes the card back to the 4, and the 5 comes again: the next hole reaches the club, and the 4 is said", async ({ shut: said, asked, signs }) => {
    await open(d, WHOLE);
    await put(1, 5);
    const five = await nextOut();
    await doing(five.arrive);
    await doing(five.lose);
    await signs();
    expect([...club.held, row.status], "CONTROL: certified on the 5").toEqual([5, 4, 4, 4, "certified"]);
    theClubPuts(1, 4);
    expect(judged(club.carried[0]).ok, "the 5 again: an older press").toBe(true);
    expect([...club.held, row.status], "CONTROL: not certified, and the 4 put back").toEqual([4, 4, 4, 4, "entered"]);
    if (said) {
      expect(badge(), "CONTROL: the page has not heard of it").toBe("Certified");
      await change();
      expect(ended(), page()).toEqual(notCertified(WHOLE));
      expect(named(1), `the player is told of the 1st. ${page()}`).toBe(true);
    }
    await put(2, 3);
    await settle();
    if (asked) {
      expect({ asked: asking(), named: named(2), club: [...club.held], hole: screen()[1] }, page()).toEqual({ asked: true, named: true, club: WHOLE, hole: 3 });
      await press(MINE);
      await settle();
    }
    expect(ended(), page()).toEqual(notCertified([4, 3, 4, 4]));
    // What the club changed is said until the next press: for the pages that heard it before that press, it was (above).
    if (!said) expect(named(1), `the player is told of the 1st. ${page()}`).toBe(true);
  });

  it("the next score after certifying goes in through Change my card: nobody is asked, and the card is not certified and does not say so", async () => {
    await open(d, WHOLE);
    await certify();
    expect(ended(), "CONTROL: certified").toEqual(certified(WHOLE));
    await change();
    expect(ended(), `opened, and not one figure moved. ${page()}`).toEqual(notCertified(WHOLE));
    await put(1, 5);
    await settle();
    expect(ended(), page()).toEqual(notCertified([5, 4, 4, 4]));
    await certify();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...certified([5, 4, 4, 4]), signed: 2 });
  });

  it("the same on a phone that keeps nothing for the tab: the certificate's number is enough", async () => {
    keepsNothingForTheTab();
    await open(d, WHOLE);
    await certify();
    await change();
    await put(1, 5);
    await settle();
    expect(ended(), page()).toEqual(notCertified([5, 4, 4, 4]));
  });

  it.each([
    { tapped: "nothing tapped before it", first: 4 },
    // The save that goes before the signature is then the first the club hears of the hole, and nothing else has said it was this phone's.
    { tapped: "the last hole tapped in the same breath", first: 6 },
  ])("Certify's answer is lost, $tapped: the club has signed it, so the player's next score is put to them once, and goes in with Change my card", async ({ first }) => {
    await open(d, WHOLE);
    if (first !== 4) await put(1, first);
    club.signs = (shown) => {
      expect(certifiedAtTheClub(shown).ok, "CONTROL: signed at the club").toBe(true);
      throw new TypeError("Failed to fetch");
    };
    await certify();
    expect({ row: row.status, badge: badge(), hole: club.held[0] }, "CONTROL: signed, and the page has not heard").toEqual({ row: "certified", badge: "Certify my card", hole: first });
    await put(1, 5);
    await settle();
    expect(ended(), page()).toEqual({ ...certified([first, 4, 4, 4]), screen: [5, 4, 4, 4], asked: true });
    await change();
    expect(ended(), page()).toEqual(notCertified([5, 4, 4, 4]));
  });

  it("a page that is never told the certificate's number, on a phone that keeps nothing for the tab: opening the card tells it, and nothing after is asked about", async () => {
    keepsNothingForTheTab();
    await open(d, WHOLE);
    club.signs = (shown) => ({ ok: certifiedAtTheClub(shown).ok });
    await certify();
    await change();
    await put(1, 5);
    await settle();
    expect(ended(), page()).toEqual(notCertified([5, 4, 4, 4]));
    await put(2, 6);
    await settle();
    expect(ended(), page()).toEqual(notCertified([5, 6, 4, 4]));
  });

  it("certified and heard, then the desk corrects the 3rd and the player certifies again on another phone: Change my card here opens that card, says the 3rd, and moves no figure", async () => {
    await open(d, WHOLE);
    await certify();
    expect(ended(), "CONTROL: certified, and heard here").toEqual(certified(WHOLE));
    theClubPuts(3, 5);
    expect(certifiedAtTheClub().ok, "CONTROL: certified again, on the other phone").toBe(true);
    await change();
    expect(ended(), page()).toEqual(notCertified([4, 4, 5, 4]));
    expect(named(3), `the player is told of the 3rd. ${page()}`).toBe(true);
    await put(1, 6);
    await settle();
    expect(ended(), page()).toEqual(notCertified([6, 4, 5, 4]));
  });

  it("a slow save of the same figures says \"certified\", and is heard after the card was opened: the page does not say Certified", async () => {
    await open(d, WHOLE);
    expect(certifiedAtTheClub().ok, "CONTROL: certified on another phone").toBe(true);
    const slow = await slowAnswer(1, 4);
    expect(row.status, "CONTROL: the same figures leave the certificate where it is").toBe("certified");
    await put(1, 5);
    await secondOut(slow);
    await answerAllBut(slow);
    expect({ asked: asking(), badge: badge(), club: [...club.held] }, "CONTROL: the 5 is asked about").toEqual({ asked: true, badge: "Certified", club: WHOLE });
    await press(CHANGE);
    await answerAllBut(slow);
    expect({ ...ended(), slow: slow.waiting }, "CONTROL: the opening and the 5 were heard first").toEqual({ ...notCertified([5, 4, 4, 4]), slow: true });
    await doing(slow.answer);
    await wait(500);
    expect(ended(), page()).toEqual(notCertified([5, 4, 4, 4]));
  });

  it("the other way round: a slow save from before says \"entered\", and is heard after Certify: the page still says Certified", async () => {
    await open(d, WHOLE);
    const slow = await slowAnswer(1, 5);
    expect({ hole: club.held[0], row: row.status }, "CONTROL: the 5 is in").toEqual({ hole: 5, row: "entered" });
    await put(1, 4);
    await secondOut(slow);
    await answerAllBut(slow);
    await press(CERTIFY);
    await answerAllBut(slow);
    expect({ ...ended(), slow: slow.waiting }, "CONTROL: certified, and heard first").toEqual({ ...certified(WHOLE), slow: true });
    await doing(slow.answer);
    await wait(500);
    expect(ended(), page()).toEqual(certified(WHOLE));
  });

  it("somebody's hole lands between Certify's save and its signature: nothing is signed, the club's card is on the screen and is said, and Certify signs that one", async () => {
    await open(d, WHOLE);
    let landed = false;
    club.signs = (shown) => {
      if (!landed) theClubPuts(2, 7);
      landed = true;
      return certifiedAtTheClub(shown);
    };
    await certify();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...notCertified([4, 7, 4, 4]), signed: 0 });
    expect(says(), "the player is told what to do").toMatch(/Check it, then certify\./);
    await certify();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...certified([4, 7, 4, 4]), signed: 1 });
  });

  /**
   * THE LAST HOLE IS PUT IN AND CERTIFY IS PRESSED WHILE THAT SAVE IS OUT, and its answer brings a hole somebody else has scored (QA, 26 Dec 2026).
   * It was drawn, signed and its line taken off in one breath. A certificate is for the card the player was shown when they pressed.
   */
  it("Certify is pressed while the last hole's save is out, and its answer brings a 7 somebody else put on the 2nd: nothing is signed, the 7 is said, and the next press signs it", async () => {
    await open(d, WHOLE);
    await put(4, 5);
    const last = await nextOut();
    theClubPuts(2, 7);
    await press(CERTIFY);
    expect({ hole: screen()[1], signed: club.signed.length, out: last.waiting }, "CONTROL: at the press the 2nd is a 4, and the save is out").toEqual({ hole: 4, signed: 0, out: true });
    await doing(last.answer);
    await settle();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...notCertified([4, 7, 4, 5]), signed: 0 });
    expect(named(2), `the player is told of the 2nd. ${page()}`).toBe(true);
    expect(says(), "and what to do").toMatch(/Check it, then certify\./);
    await certify();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...certified([4, 7, 4, 5]), signed: 1 });
  });

  it("CONTROL: the same press, and nothing of anybody else's comes with the answer: one press signs", async () => {
    await open(d, WHOLE);
    await put(4, 5);
    const last = await nextOut();
    await press(CERTIFY);
    await doing(last.answer);
    await settle();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...certified([4, 4, 4, 5]), signed: 1 });
  });

  /** The last hole is put in, its save goes out, `meanwhile` happens at the club, and Certify is pressed. */
  const certifiedWithASaveOut = async (held: Card, meanwhile: () => void = () => {}): Promise<OnItsWay> => {
    await open(d, held);
    await put(4, 5);
    const last = await nextOut();
    meanwhile();
    await press(CERTIFY);
    expect({ screen: screen(), signed: club.signed.length, out: last.waiting }, "CONTROL: at the press nothing has come in, and the save is out").toEqual({ screen: [...held.slice(0, 3), 5], signed: 0, out: true });
    return last;
  };

  it("the same press, and the 6 on the 2nd is a pick-up at the club now, recorded as the same 6: nothing is signed, it is said, and the next press signs it", async () => {
    const last = await certifiedWithASaveOut([4, 6, 4, 4], () => theClubPuts(2, "P"));
    await doing(last.answer);
    await settle();
    const now = { club: [4, "P", 4, 5], screen: [4, 6, 4, 5], asked: false };
    expect({ ...end(), row: row.status, signed: club.signed.length }, page()).toEqual({ ...now, row: "entered", signed: 0 });
    expect(says()).toContain("Hole 2 is now picked up. Check it, then certify.");
    await certify();
    expect({ ...end(), row: row.status, signed: club.signed.length }, page()).toEqual({ ...now, row: "certified", signed: 1 });
  });

  it("the same press, and the 2nd has been cleared at the club: nothing is signed, the blank is said, and nobody is told to certify it; put in again, one press signs", async () => {
    const last = await certifiedWithASaveOut(WHOLE, () => theClubPuts(2, n));
    await doing(last.answer);
    await settle();
    expect({ ...end(), row: row.status, signed: club.signed.length }, page()).toEqual({ club: [4, n, 4, 5], screen: [4, n, 4, 5], asked: false, row: "entered", signed: 0 });
    expect({ blank: says().includes("Hole 2 is now blank. Check it."), certifies: says().includes("then certify") }, page()).toEqual({ blank: true, certifies: false });
    await put(2, 4);
    await settle();
    await certify();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...certified([4, 4, 4, 5]), signed: 1 });
  });

  it("one hole comes with the save that was out, and another with the one that goes before the signature: the line names both, and the next press signs them", async () => {
    const last = await certifiedWithASaveOut(WHOLE, () => theClubPuts(2, 7));
    await doing(last.answer);
    const before = await nextOut();
    theClubPuts(3, 8);
    await doing(before.answer);
    await settle();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...notCertified([4, 7, 8, 5]), signed: 0 });
    expect(says()).toContain("Hole 2 is now 7; hole 3 is now 8. Check it, then certify.");
    await certify();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...certified([4, 7, 8, 5]), signed: 1 });
  });

  it("the 7 comes in, and the player scores another hole while Certify still waits, which takes the line away: nothing is signed, and the 7 is said again", async () => {
    const last = await certifiedWithASaveOut(WHOLE, () => theClubPuts(2, 7));
    await doing(last.answer);
    const before = await nextOut();
    expect(says(), "CONTROL: said as it came").toContain("Hole 2 is now 7.");
    // Long enough to have been read: a press sooner than that leaves the line where it is.
    await wait(500);
    await put(1, 6);
    expect(says(), "CONTROL: a press takes the line away").not.toContain("Hole 2 is now 7.");
    await doing(before.answer);
    await settle();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...notCertified([6, 7, 4, 5]), signed: 0 });
    expect(says()).toContain("Hole 2 is now 7. Check it, then certify.");
    await certify();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...certified([6, 7, 4, 5]), signed: 1 });
  });

  it("CONTROL: the player's own next score while Certify waits is no change of anybody else's: the one press signs the card with it", async () => {
    const last = await certifiedWithASaveOut(WHOLE);
    await put(1, 6);
    await doing(last.answer);
    await settle();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...certified([6, 4, 4, 5]), signed: 1 });
  });

  it("the page is one from before this phone's own 6 on the 2nd was stored, and that 6 comes in while Certify waits: nothing is signed, and it is said as this phone's own", async () => {
    await open(d, WHOLE);
    const old = d.screen();
    await put(2, 6);
    await settle();
    expect(club.held, "CONTROL: the 6 is in").toEqual([4, 6, 4, 4]);
    await backTo(old);
    expect(screen(), "CONTROL: drawn from before it").toEqual(WHOLE);
    await put(4, 5);
    const last = await nextOut();
    await press(CERTIFY);
    await doing(last.answer);
    await settle();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...notCertified([4, 6, 4, 5]), signed: 0 });
    expect(says()).toContain("Your card now has what this phone sent before the page was loaded again. Hole 2 is now 6. Check it, then certify.");
  });

  /** Every card the club signs from here on, as it held it then. */
  const cardsSigned = (): Card[] => {
    const cards: Card[] = [];
    club.signs = (shown) => {
      const said = certifiedAtTheClub(shown);
      if (said.ok) cards.push([...club.held]);
      return said;
    };
    return cards;
  };

  /**
   * THE CARD SIGNED IS THE CLUB'S, AND NOT THE SCREEN'S (QA, 27 Dec 2026). A hole that came in is scored over while Certify's own save is out:
   * the screen has the player's figure, and the club still has the other, which is on no card they pressed Certify on and no press of theirs.
   */
  it.each([{ over: 4 }, { over: 6 }] as const)("the 7 comes in, and the player scores a $over over it while Certify's own save is out: no card with the 7 is signed, the $over goes up first, and the one press signs it", async ({ over }) => {
    const signed = cardsSigned();
    const last = await certifiedWithASaveOut(WHOLE, () => theClubPuts(2, 7));
    await doing(last.answer);
    const own = await nextOut();
    expect(says(), "CONTROL: the 7 is on the screen, and said").toContain("Hole 2 is now 7.");
    // She has read it: scored over sooner than that, the 7 stands and she is asked (`every-press-is-judged-in-its-order`).
    await wait(500);
    await put(2, over);
    expect({ screen: screen(), signed: [...signed], out: own.waiting }, "CONTROL: scored over while Certify's save is out").toEqual({ screen: [4, over, 4, 5], signed: [], out: true });
    await doing(own.answer);
    await settle();
    expect({ ...ended(), signed }, page()).toEqual({ ...certified([4, over, 4, 5]), signed: [[4, over, 4, 5]] });
  });

  it("the page is one from before this phone's own 6 on the 2nd was stored, and the player scores a 5 there while Certify's own save is out: no card with the 6 is signed, the 5 goes up first, and the one press signs it", async () => {
    const signed = cardsSigned();
    await open(d, WHOLE);
    const old = d.screen();
    await put(2, 6);
    await settle();
    expect(club.held, "CONTROL: the 6 is in").toEqual([4, 6, 4, 4]);
    await backTo(old);
    expect(screen(), "CONTROL: drawn from before it").toEqual(WHOLE);
    await press(CERTIFY);
    const own = await nextOut();
    await put(2, 5);
    expect({ screen: screen(), signed: [...signed], out: own.waiting }, "CONTROL: the 5 is pressed while Certify's save is out").toEqual({ screen: [4, 5, 4, 4], signed: [], out: true });
    await doing(own.answer);
    await settle();
    expect({ ...ended(), signed }, page()).toEqual({ ...certified([4, 5, 4, 4]), signed: [[4, 5, 4, 4]] });
  });

  /** Golf, 27 Dec 2026, Rule 3.3b: the certificate is for the scores in front of the player as they pressed. One pressed after it is a change to a certified card. */
  it.each([{ answer: "kept" }, { answer: "opened" }] as const)("the player presses a 5 on the 2nd once Certify's own save has left: the 4 is certified, both figures are put to them, and the card is $answer", async ({ answer }) => {
    await open(d, WHOLE);
    await press(CERTIFY);
    const own = await nextOut();
    await put(2, 5);
    expect({ screen: screen(), signed: club.signed.length, out: own.waiting }, "CONTROL: the 5 is pressed while Certify's save is out").toEqual({ screen: [4, 5, 4, 4], signed: 0, out: true });
    await doing(own.answer);
    await settle();
    expect({ ...end(), row: row.status, signed: club.signed.length }, page()).toEqual({ club: WHOLE, screen: [4, 5, 4, 4], asked: true, row: "certified", signed: 1 });
    expect(says()).toContain("for hole 2 than the card you certified. Certified card: 4. This phone: 5.");
    if (answer === "kept") {
      await press(KEEP);
      await settle();
      expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...certified(WHOLE), signed: 1 });
      return;
    }
    await change();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...notCertified([4, 5, 4, 4]), signed: 1 });
    await certify();
    expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...certified([4, 5, 4, 4]), signed: 2 });
  });

  it("a hole lands in that gap both times: nothing is signed, and the page says the card was changed", async () => {
    await open(d, WHOLE);
    let [times, hole] = [0, 1];
    club.signs = (shown) => {
      times += 1;
      hole += 1;
      // The first lands and is taken off again, so the second save brings nothing new to say.
      theClubPuts(hole, 7);
      const said = certifiedAtTheClub(shown);
      theClubPuts(hole, 4);
      return said;
    };
    await certify();
    expect({ times, signed: club.signed.length, row: row.status, badge: badge() }, page()).toEqual({ times: 2, signed: 0, row: "entered", badge: "Certify my card" });
    expect(says()).toContain(CARD_CHANGED_BEFORE_SIGNING);
  });

  it.each([{ sixLands: "before" }, { sixLands: "after" }] as const)("case 4, the page left as the certified card is kept: the choice goes when it is opened again, and the 6 that lands $sixLands that goes over nothing", async ({ sixLands }) => {
    await open(d, WHOLE);
    await put(1, 6);
    const six = await nextOut();
    await doing(six.lose);
    expect(certifiedAtTheClub().ok, "CONTROL: certified on another phone of theirs").toBe(true);
    await reload();
    await loseAll();
    await settle();
    expect({ asked: asking(), screen: screen()[0], club: [...club.held], row: row.status }, "CONTROL: asked, on a certified card").toEqual({ asked: true, screen: 6, club: WHOLE, row: "certified" });
    await press(KEEP);
    await shut();
    await loseAll();
    if (sixLands === "before") await doing(six.arrive);
    await reload();
    await settle();
    if (sixLands === "after") await doing(six.arrive);
    await settle();
    expect(ended(), page()).toEqual(certified(WHOLE));
  });

  /**
   * CERTIFY IS PRESSED IN THE MOMENT SOMEBODY ELSE'S FIGURE IS DRAWN (27 Dec 2026), and no save is out. Rule 3.3b: she says that these hole
   * scores are right, and nobody reads a new one in no time at all. The rows above have the figure come in after the press; here it came in the
   * same millisecond before, and the clock is held. The figure is said, nothing is signed, and the next press, half a second on, signs it.
   */
  describe("Certify, as somebody else's figure is drawn", () => {
    /** Hole 1 is scored here, and the answer to it brings `meanwhile`. */
    const drawnNow = async (held: Card, meanwhile: () => void): Promise<void> => {
      await open(d, held);
      await put(1, 5);
      const save = await nextOut();
      meanwhile();
      await doing(save.answer);
      await wait(0);
      expect({ screen: screen().map((v) => v === null), signed: club.signed.length }, "CONTROL: the club's card is on the screen").toEqual({ screen: club.held.map((v) => v === null), signed: 0 });
    };

    it.each([
      { what: "their 4 fills the last hole, and the button has only just come", held: [4, 4, 4, n], hole: 4, theirs: 4, now: "4", shows: 4 },
      { what: "their 7 goes over her 4", held: [4, 4, 4, 4], hole: 2, theirs: 7, now: "7", shows: 7 },
      { what: "their pick-up goes over her 4", held: [4, 4, 4, 4], hole: 2, theirs: "P", now: "picked up", shows: 6 },
    ] as { what: string; held: Card; hole: number; theirs: number | "P"; now: string; shows: number }[])("$what: nothing is signed, it is said, and the next press signs it", async ({ held, hole, theirs, now, shows }) => {
      await drawnNow(held, () => theClubPuts(hole, theirs));
      await certify();
      const withHer5 = (card: Card): Card => card.map((v, i) => (i === 0 ? 5 : v));
      const at = (v: number | "P"): Card => withHer5(held).map((was, i) => (i === hole - 1 ? v : was));
      expect({ ...end(), row: row.status, signed: club.signed.length }, page()).toEqual({ club: at(theirs), screen: at(shows), asked: false, row: "entered", signed: 0 });
      expect(says()).toContain(`Hole ${hole} is now ${now}. Check it, then certify.`);
      await wait(500);
      await certify();
      expect({ ...end(), row: row.status, signed: club.signed.length }, page()).toEqual({ club: at(theirs), screen: at(shows), asked: false, row: "certified", signed: 1 });
    });

    /** A card with a hole missing has no button to sign it, so nothing can be pressed there and nothing says to. */
    it("they take her 4 off the 2nd: there is nothing to press, the blank is said, and nobody is told to certify it", async () => {
      await drawnNow(WHOLE, () => theClubPuts(2, n));
      if (CERTIFY.test(says())) await certify();
      await settle();
      expect({ ...end(), row: row.status, signed: club.signed.length }, page()).toEqual({ club: [5, n, 4, 4], screen: [5, n, 4, 4], asked: false, row: "entered", signed: 0 });
      expect({ blank: says().includes("Hole 2 is now blank. Check it."), certifies: says().includes("then certify") }, page()).toEqual({ blank: true, certifies: false });
    });

    /** Certified and flagged on her other phone. The save this phone sends by itself, once the page is opened again, is the one that brings the 7. */
    it("the card is certified and flagged, and the desk's 7 has just come in: the flag is not taken back over it, it is said, and the next press signs it", async () => {
      await open(d, WHOLE);
      await put(1, 5);
      await doing((await nextOut()).lose);
      await put(1, 4);
      await doing((await nextOut()).lose);
      await shut();
      await loseAll();
      expect([certifiedAtTheClub().ok, flaggedAtTheClub().ok, club.held], "CONTROL: certified and flagged on her other phone").toEqual([true, true, WHOLE]);
      await reload();
      const itself = await nextOut();
      theClubPuts(3, 7);
      await doing(itself.answer);
      await wait(0);
      expect({ screen: screen(), row: row.status }, "CONTROL: the 7 is drawn, on a flagged card").toEqual({ screen: [4, 4, 7, 4], row: "disputed" });
      await certify();
      expect({ ...end(), row: row.status, signed: club.signed.length }, page()).toEqual({ club: [4, 4, 7, 4], screen: [4, 4, 7, 4], asked: false, row: "disputed", signed: 0 });
      expect(says()).toContain("Hole 3 is now 7. Check it, then certify.");
      await wait(500);
      await certify();
      expect({ ...end(), row: row.status, signed: club.signed.length }, page()).toEqual({ club: [4, 4, 7, 4], screen: [4, 4, 7, 4], asked: false, row: "certified", signed: 1 });
    });

    it.each([
      { what: "nothing of anybody else's came in", meanwhile: () => {} },
      {
        what: "somebody has written the 2nd since, and it is the same 4",
        meanwhile: () => {
          theClubPuts(2, 7);
          theClubPuts(2, 4);
        },
      },
    ])("CONTROL: $what: one press signs", async ({ meanwhile }) => {
      await drawnNow(WHOLE, meanwhile);
      await certify();
      expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...certified([5, 4, 4, 4]), signed: 1 });
    });

    /** The phone puts its own clock right just then. A second has gone by for her all the same, and she has read the 7. */
    it.each([
      { back: "an hour", by: 3_600_000 },
      { back: "five seconds", by: 5_000 },
    ])("their 7 went over her 4, the phone's clock is put back $back, and she presses a second later: one press signs", async ({ by }) => {
      await drawnNow(WHOLE, () => theClubPuts(2, 7));
      vi.setSystemTime(Date.now() - by);
      await wait(1_000);
      await certify();
      expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...certified([5, 7, 4, 4]), signed: 1 });
    });

    it("CONTROL: their 4 filled the last hole half a second ago: one press signs", async () => {
      await drawnNow([4, 4, 4, n], () => theClubPuts(4, 4));
      await wait(500);
      await certify();
      expect({ ...ended(), signed: club.signed.length }, page()).toEqual({ ...certified([5, 4, 4, 4]), signed: 1 });
    });
  });
});

describe("the committee accepts a card while the page is open: by round code", () => {
  aFreshPhoneForEachRow();
  aClubThatReadsTheOrder();
  const APPROVED = "zz That card has been approved.";
  const refuses = () => {
    row.status = "approved";
    club.signs = () => ({ ok: false, error: APPROVED });
  };

  it("not signed by the player: Certify is refused and says why, and the page never says Certified", async () => {
    await open(ROUND_CODE_IN_ORDER, WHOLE);
    refuses();
    await certify();
    expect({ badge: badge(), signed: club.signed.length, row: row.status }, page()).toEqual({ badge: "Certify my card", signed: 0, row: "approved" });
    expect(says()).toContain(APPROVED);
  });

  it("signed by the player first: after a save of the same figures the page says that the committee has approved it, and offers neither Certify nor Change my card", async () => {
    await open(ROUND_CODE_IN_ORDER, WHOLE);
    await certify();
    refuses();
    await put(1, 4);
    await settle();
    const said = says().replace(/\s+/g, " ");
    expect({ badge: badge(), approved: said.includes(CERTIFIED_LINE.approved), change: said.includes("Change my card"), row: row.status }, page()).toEqual({
      badge: "neither", approved: true, change: false, row: "approved",
    });
  });
});

/** A page drawn before the club said its number says no order, and signs and scores as it did. */
describe.each(FROM_BEFORE.filter((d) => OWN.some((own) => own.key === d.key)))("a page from before: $name", (d: Door) => {
  aFreshPhoneForEachRow();
  aClubThatReadsTheOrder();

  it("certifies, opens the card, and its next score comes in and is not asked about", async () => {
    await open(d, WHOLE);
    await certify();
    expect({ row: row.status, signed: club.signed.length, badge: badge() }).toEqual({ row: "certified", signed: 1, badge: "Certified" });
    await change();
    await put(1, 5);
    await settle();
    expect(ended(), page()).toEqual(notCertified([5, 4, 4, 4]));
  });

  it("a score over a card certified on another phone is put to the player, though it says no order, and goes in with Change my card", async () => {
    await open(d, WHOLE);
    expect(certifiedAtTheClub().ok).toBe(true);
    await put(1, 5);
    await settle();
    expect(ended(), page()).toEqual({ ...certified(WHOLE), screen: [5, 4, 4, 4], asked: true });
    await change();
    expect(ended(), page()).toEqual(notCertified([5, 4, 4, 4]));
  });
});
