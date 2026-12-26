import { describe, expect, it, vi } from "vitest";
// First, before any screen: the stand-ins are there.
import { aFreshPhoneForEachRow, asking, club, doing, end, n, named, nextOut, open, out, press, put, reload, says, screen, secondOut, settle, shut, wait, type Card, type Door, type Save as OnItsWay } from "./lost-score-doors";
import { aClubThatReadsTheOrder, certifiedAtTheClub, FROM_BEFORE, judged, MY_CARD_IN_ORDER, ROUND_CODE_IN_ORDER, row, theClubPuts } from "./ordered-doors";
import { CARD_CHANGED_BEFORE_SIGNING } from "@/lib/domain/card-approval";
import { openPage, pressesOnACard } from "@/lib/domain/page-presses";
import { cleanSaveFrom, judgeSave, readSends, sendsAfter, type Page, type SaveFrom } from "@/lib/domain/save-order";

/**
 * A CERTIFICATE IS A PRESS ON EVERY HOLE (the ruling on a signed card, 26 Dec 2026; slice 1). Rule 3.3b: the player says these hole
 * scores are right. So what was pressed before it and lands after it goes over nothing, what somebody else read before it is asked
 * about, and the player's own next score, pressed knowing the card is certified, comes in and takes the certificate off.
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
  return {
    at,
    /** Taken, or put to whoever sent it. */
    takes(who: string, save: Save): boolean {
      const from = cleanSaveFrom(save.from, 1);
      if (typeof from === "string") throw new Error("CONTROL: every save here says its order");
      const page: Page = { key: `${who}.${from.p}`, seen: from.seen, n: from.n };
      const verdict = judgeSave({ page, writeNo: at.writeNo, sends: at.sends, sent: save.card, stored: at.held, read: save.read });
      if (!verdict.ok) return false;
      const after = at.held.map((v, i) => (verdict.write.includes(i) ? (save.card[i] ?? null) : v));
      at.sends = sendsAfter({ sends: at.sends, no: at.writeNo + 1, before: at.held, after, page, took: verdict.took, whole: false });
      if (verdict.write.length > 0) Object.assign(at, { writeNo: at.writeNo + 1, certified: false });
      at.held = after;
      return true;
    },
    certifies(): void {
      const { sends, writeNo } = stampsOfTheWhole({ writeNo: at.writeNo, sends: at.sends, before: at.held });
      Object.assign(at, { sends: readSends(sends, 1), writeNo: at.writeNo + writeNo.increment, certified: true });
    },
  };
}

/**
 * THE CLUB, WORKED BY HAND: it holds the newest of the player's presses it has been told of, whatever order they came in; it is
 * certified until that figure moves; and somebody else's score is asked about where the figure moved, or was certified, after they read it.
 */
function byHand(first: Score) {
  let newest = 0;
  const now = { figure: first, certified: false, moves: 0 };
  return {
    now,
    hears(nth: number, figure: Score) {
      if (nth <= newest) return;
      newest = nth;
      if (figure !== now.figure) Object.assign(now, { figure, certified: false, moves: now.moves + 1 });
    },
    certified: () => void Object.assign(now, { certified: true, moves: now.moves + 1 }),
  };
}

/** The player's `acts` on their one hole. The save of act `held` is not heard of, and lands after act `lands`. The desk reads after act `deskReads`, and its 6 lands last. */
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
    player.answered(save.from, { taken: ok, writeNo: at.at.writeNo });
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
      // Certify sends the card on the screen first, and signs what the club answers with.
      if (pressed.length > 0) arrives(made(), true);
      at.certifies();
      hand.certified();
      player.answered(undefined, { taken: false, writeNo: at.at.writeNo });
    } else {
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
  return taken === (theirs.moves === hand.now.moves) ? "" : `${story}; the desk read after ${deskReads + 1}: its 6 was ${taken ? "written" : "asked about"}`;
}

describe("the rule: every order of a player's presses, certificates and clears on one hole", () => {
  const ACTS: Act[] = [5, 4, n, "certify"];
  const every = (length: number): Act[][] => (length === 0 ? [[]] : every(length - 1).flatMap((acts) => ACTS.map((act) => [...acts, act])));

  it("the newest press stands, a certificate stays until the figure moves, and somebody else's score is asked about only where either came after they read it", () => {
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
const THEIRS = /^(Use theirs|Discard them)$/;
const MINE = /^(Keep mine|Send these holes)$/;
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
 * Certify signs nothing until the save before it is answered, so the page that signs has heard its own 5.
 */
const CERTIFIED_BY: { how: string; asked: boolean; signs: () => Promise<void> }[] = [
  { how: "certified here", asked: false, signs: certify },
  {
    how: "certified here, and the answer to Certify is lost",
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
    asked: true,
    signs: async () => {
      keepsNothingForTheTab();
      club.signs = (shown) => ({ ok: certifiedAtTheClub(shown).ok });
      await certify();
    },
  },
  { how: "certified on another phone of theirs", asked: true, signs: async () => void certifiedAtTheClub() },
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

  it.each(CERTIFIED_BY)("case 46: a 5 whose answer is lost, $how; the desk opens the card and puts the 4 back, and the 5 comes again: the next hole reaches the club, and the 4 is said", async ({ asked, signs }) => {
    await open(d, WHOLE);
    await put(1, 5);
    const five = await nextOut();
    await doing(five.arrive);
    await doing(five.lose);
    await signs();
    expect([...club.held, row.status], "CONTROL: certified on the 5").toEqual([5, 4, 4, 4, "certified"]);
    theClubPuts(1, 4);
    expect(judged(club.carried[0]).ok, "the 5 again: an older press").toBe(true);
    expect([...club.held, row.status], "CONTROL: opened, and the 4 put back").toEqual([4, 4, 4, 4, "entered"]);
    await put(2, 3);
    await settle();
    if (asked) {
      expect({ asked: asking(), named: named(2), club: [...club.held], hole: screen()[1] }, page()).toEqual({ asked: true, named: true, club: WHOLE, hole: 3 });
      await press(MINE);
      await settle();
    }
    expect(ended(), page()).toEqual(notCertified([4, 3, 4, 4]));
    expect(named(1), `the player is told of the 1st. ${page()}`).toBe(true);
  });

  it("the next score after certifying is the player's own: it comes in, nobody is asked, and the card is not certified and does not say so", async () => {
    await open(d, WHOLE);
    await certify();
    expect(ended(), "CONTROL: certified").toEqual(certified(WHOLE));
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
    await put(1, 5);
    await settle();
    expect(ended(), page()).toEqual(notCertified([5, 4, 4, 4]));
  });

  it.each([
    { tapped: "nothing tapped before it", first: 4 },
    // The save that goes before the signature is then the first the club hears of the hole, and nothing else has said it was this phone's.
    { tapped: "the last hole tapped in the same breath", first: 6 },
  ])("the same where Certify's answer is lost, $tapped: the club has signed it, and the player's next score is not asked about", async ({ first }) => {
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
    expect(ended(), page()).toEqual(notCertified([5, 4, 4, 4]));
  });

  it("a page that is never told the certificate's number, on a phone that keeps nothing for the tab: asked once about its own next score, and no more", async () => {
    keepsNothingForTheTab();
    await open(d, WHOLE);
    club.signs = (shown) => ({ ok: certifiedAtTheClub(shown).ok });
    await certify();
    await put(1, 5);
    await settle();
    expect({ asked: asking(), club: [...club.held], screen: screen() }, page()).toEqual({ asked: true, club: WHOLE, screen: [5, 4, 4, 4] });
    await press(MINE);
    await settle();
    expect(ended(), page()).toEqual(notCertified([5, 4, 4, 4]));
    await put(2, 6);
    await settle();
    expect(ended(), page()).toEqual(notCertified([5, 6, 4, 4]));
  });

  it("certified and heard, then the desk corrects the 3rd and the player certifies again on another phone: a tap here is asked about, and that certificate stands", async () => {
    await open(d, WHOLE);
    await certify();
    expect(ended(), "CONTROL: certified, and heard here").toEqual(certified(WHOLE));
    theClubPuts(3, 5);
    expect(certifiedAtTheClub().ok, "CONTROL: certified again, on the other phone").toBe(true);
    await put(1, 6);
    await settle();
    // The club's 4 on the 1st is the figure this phone landed. It is that phone's signature that stands on it now.
    expect({ asked: asking(), club: [...club.held], screen: screen()[0], row: row.status }, page()).toEqual({ asked: true, club: [4, 4, 5, 4], screen: 6, row: "certified" });
  });

  it("a slow save of the same figures says \"certified\", and is heard after the save that took the certificate off: the page does not say Certified", async () => {
    await open(d, WHOLE);
    await certify();
    const slow = await slowAnswer(1, 4);
    expect(row.status, "CONTROL: the same figures leave the certificate where it is").toBe("certified");
    await put(1, 5);
    await secondOut(slow);
    await answerAllBut(slow);
    expect({ ...ended(), slow: slow.waiting }, "CONTROL: the 5 was heard first").toEqual({ ...notCertified([5, 4, 4, 4]), slow: true });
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

  it.each([{ sixLands: "before" }, { sixLands: "after" }] as const)("case 4, the page left as theirs is chosen: the choice goes when it is opened again, and the 6 that lands $sixLands that goes over nothing", async ({ sixLands }) => {
    await open(d, WHOLE);
    await certify();
    await reload();
    await put(1, 6);
    const six = await nextOut();
    await doing(six.lose);
    await reload();
    await loseAll();
    await settle();
    expect({ asked: asking(), screen: screen()[0], club: [...club.held], row: row.status }, "CONTROL: asked, on a certified card").toEqual({ asked: true, screen: 6, club: WHOLE, row: "certified" });
    await press(THEIRS);
    await shut();
    await loseAll();
    if (sixLands === "before") await doing(six.arrive);
    await reload();
    await settle();
    if (sixLands === "after") await doing(six.arrive);
    await settle();
    expect(ended(), page()).toEqual(sixLands === "before" ? notCertified(WHOLE) : certified(WHOLE));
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

  it("CONTROL: signed by the player first: the page goes on saying Certified after a save of the same figures", async () => {
    await open(ROUND_CODE_IN_ORDER, WHOLE);
    await certify();
    refuses();
    await put(1, 4);
    await settle();
    expect({ badge: badge(), row: row.status }, page()).toEqual({ badge: "Certified", row: "approved" });
  });
});

/** A page drawn before the club said its number says no order, and signs and scores as it did. */
describe.each(FROM_BEFORE.filter((d) => OWN.some((own) => own.key === d.key)))("a page from before: $name", (d: Door) => {
  aFreshPhoneForEachRow();
  aClubThatReadsTheOrder();

  it("certifies, and its next score comes in and is not asked about", async () => {
    await open(d, WHOLE);
    await certify();
    expect({ row: row.status, signed: club.signed.length, badge: badge() }).toEqual({ row: "certified", signed: 1, badge: "Certified" });
    await put(1, 5);
    await settle();
    expect(ended(), page()).toEqual(notCertified([5, 4, 4, 4]));
  });
});
