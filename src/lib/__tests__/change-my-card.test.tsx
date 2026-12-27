import { describe, expect, it, vi } from "vitest";
// First, before any screen: the stand-ins are there.
import { aFreshPhoneForEachRow, asking, backTo, byRoundCode, club, DESK_SAVED, doing, end, enter, nextOut, open, out, phone, press, put, reload, says, screen, settle, shut, wait, type Card, type Door } from "./lost-score-doors";
import { aClubThatReadsTheOrder, certifiedAtTheClub, CLOSED_WORDS, flaggedAtTheClub, MY_CARD_IN_ORDER, posted, ROUND_CODE_IN_ORDER, row, theClubPuts } from "./ordered-doors";
import { EndCheckPanel, type EndCheckView } from "@/components/PlayGroupKeeping";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { CARD_NOT_REACHED_WORDS, CARD_OPENED_WORDS, CERTIFIED_CARD_REFUSAL, CERTIFIED_LINE, flaggedLine, FOLLOWER_CERTIFIED_LINE, NOT_OPENED_WORDS, type CardOpens } from "@/lib/domain/card-approval";
import { DESK_CERTIFIED_SINCE, DESK_CHANGES_CERTIFIED } from "@/lib/domain/card-review";
import { cardRevision } from "@/lib/domain/pending-card";
import { holedIn } from "@/lib/domain/phone-card";
import { ROUND_DELETED_HEADING, ROUND_DELETED_LINE } from "@/lib/domain/round-gone";
import type { Pressable } from "./pressable";

/**
 * CHANGE MY CARD (the ruling on a signed card and its later decision, 26 Dec 2026). A certified card is changed by no save. Its player
 * opens it with one button, until the committee approves it where staff approve, and for 15 minutes where nobody does; the desk is
 * asked, and says yes to its own question. Nobody is refused without words that say what to do and somebody or something that can.
 *
 * The screens are the real ones, and the club's answer is the app's own rule (`certificateAfter`). The time is the club's: here it is
 * `row.opens`, and no page works it out. `change-my-card.audit` asks the same of real rows and of the clock.
 * Four holes, par 4, every one a 4.
 */

const WHOLE: Card = [4, 4, 4, 4];
const CHANGE = "Change my card";
const KEEP = "Keep the certified card";
const bare = (words: string) => words.replace(/\s+/g, "");
/** The sentence, where the page says it; else everything the page does say, so that a red prints it. */
const told = (words: string) => (bare(says()).includes(bare(words)) ? words : says().replace(/\s+/g, " ").trim());
const page = () => `the page says: "${says().replace(/\s+/g, " ").trim()}"`;
/** Which of these buttons the page has, in the order it draws them. */
const buttons = (...names: string[]) => phone.box.all().filter((x) => x.nodeName === "BUTTON").map((x) => x.textContent.trim()).filter((said) => names.includes(said));
/** Every filled button on the page. */
const filledButtons = () => phone.box.all().filter((x) => x.nodeName === "BUTTON" && String(x.props.className).split(" ").includes("btn-primary")).map((x) => x.textContent.trim());
const now = () => ({ ...end(), row: row.status });
const certified = (card: Card) => ({ club: card, screen: card, asked: false, row: "certified" });
const opened = (card: Card) => ({ club: card, screen: card, asked: false, row: "entered" });
/** What each save said of the certificate. */
const said = () => club.carried.map((s) => s.certificate);
const pressed = async (name: string | RegExp) => {
  await press(name);
  await settle();
};

describe.each([ROUND_CODE_IN_ORDER, MY_CARD_IN_ORDER])("a player's own certified card: $name", (d: Door) => {
  aFreshPhoneForEachRow();
  aClubThatReadsTheOrder();
  /** The page, drawn on a card that is certified. */
  const opensCertified = async (opens: CardOpens = "approval") => {
    await open(d, WHOLE);
    row.opens = opens;
    expect(certifiedAtTheClub().ok, "CONTROL: certified").toBe(true);
    await reload();
  };

  it.each([
    { opens: "approval", button: [CHANGE] },
    { opens: "minutes", button: [CHANGE] },
    { opens: "passed", button: [] },
    { opens: "file", button: [] },
    { opens: "closed", button: [] },
  ] as { opens: CardOpens; button: string[] }[])("drawn certified, $opens: it says so in the ruled words, and the button is there only where it opens", async ({ opens, button }) => {
    await opensCertified(opens);
    expect({ says: told(CERTIFIED_LINE[opens]), button: buttons(CHANGE, "Certify my card"), sent: club.carried.length }).toEqual({ says: CERTIFIED_LINE[opens], button, sent: 0 });
  });

  it.each(["approval", "minutes"] as CardOpens[])("%s: it opens with one press and not one figure moves; the next score goes in, and it is certified again", async (opens) => {
    await opensCertified(opens);
    await pressed(CHANGE);
    expect({ ...now(), says: told(CARD_OPENED_WORDS), said: said() }, page()).toEqual({ ...opened(WHOLE), says: CARD_OPENED_WORDS, said: ["open"] });
    expect(posted[0].order, "it is no press on any hole").toBeUndefined();
    await put(1, 5);
    await settle();
    expect({ ...now(), said: new Set(said().slice(1)) }, "no save after it says anything of a certificate").toEqual({ ...opened([5, 4, 4, 4]), said: new Set([undefined]) });
    await pressed(/Certify my card/);
    expect({ ...now(), says: told(CERTIFIED_LINE[opens]) }, page()).toEqual({ ...certified([5, 4, 4, 4]), says: CERTIFIED_LINE[opens] });
  });

  it("case 27: drawn inside the 15 minutes and pressed after them: not opened, the ruled words, and the button is gone", async () => {
    await opensCertified("minutes");
    row.opens = "passed";
    await pressed(CHANGE);
    expect({ ...now(), says: [told(NOT_OPENED_WORDS.passed), told(CERTIFIED_LINE.passed)], button: buttons(CHANGE) }, page()).toEqual({
      ...certified(WHOLE), says: [NOT_OPENED_WORDS.passed, CERTIFIED_LINE.passed], button: [],
    });
  });

  it("case 30: the round was closed while the page was open: refused as closed, in those words, and still certified", async () => {
    await opensCertified();
    row.opens = "closed";
    await pressed(CHANGE);
    expect({ ...now(), says: told(CLOSED_WORDS) }, page()).toEqual({ ...certified(WHOLE), says: CLOSED_WORDS });
  });

  it("case 3: no signal: the page says that the club did not answer, nothing goes later by itself, and the button is there to press again", async () => {
    await opensCertified();
    await press(CHANGE);
    await doing((await nextOut()).lose);
    await wait(500);
    expect({ ...now(), says: told(CARD_NOT_REACHED_WORDS), button: buttons(CHANGE) }, page()).toEqual({ ...certified(WHOLE), says: CARD_NOT_REACHED_WORDS, button: [CHANGE] });
    phone.heard("online");
    await wait(60_000);
    expect({ sent: club.carried.length, waiting: out().length, row: row.status }, "an hour later nobody is looking at the card").toEqual({ sent: 1, waiting: 0, row: "certified" });
    await reload();
    await wait(60_000);
    expect({ sent: club.carried.length, row: row.status }, "nor when the page is opened again").toEqual({ sent: 1, row: "certified" });
    await pressed(CHANGE);
    expect(now(), page()).toEqual(opened(WHOLE));
  });

  it.each([
    { how: "case 53: the club opened it and the answer was lost", arrives: true },
    { how: "case 54: it never reached the club", arrives: false },
  ])("$how: the same words, for the phone cannot know; pressed again after the 15 minutes, the club says which", async ({ arrives }) => {
    await opensCertified("minutes");
    await press(CHANGE);
    const save = await nextOut();
    if (arrives) await doing(save.arrive);
    await doing(save.lose);
    await wait(500);
    expect({ says: told(CARD_NOT_REACHED_WORDS), button: buttons(CHANGE), row: row.status }, page()).toEqual({ says: CARD_NOT_REACHED_WORDS, button: [CHANGE], row: arrives ? "entered" : "certified" });
    row.opens = "passed";
    await pressed(CHANGE);
    const words = arrives ? CARD_OPENED_WORDS : NOT_OPENED_WORDS.passed;
    expect({ ...now(), says: told(words) }, page()).toEqual({ ...(arrives ? opened(WHOLE) : certified(WHOLE)), says: words });
  });

  const question = (holes: [hole: number, certified: number, phone: number][], opens = true) =>
    holes.map(([hole, was, is]) => `This phone has another score for hole ${hole} than the card you certified. Certified card: ${was}. This phone: ${is}.${opens ? "" : ` The ${was} stands. Ask the committee if it is wrong.`}`);
  /** Scores entered here after the card was certified on another phone of theirs, which this page has not heard of. */
  const asksOver = async (...holes: [hole: number, v: number][]) => {
    for (const [hole, v] of holes) await put(hole, v);
    await settle();
  };

  it.each([{ answer: KEEP }, { answer: CHANGE }])("case 7: another score here than on the card they certified, two holes: one line each, the certified card first, and \"$answer\" is done at once", async ({ answer }) => {
    await open(d, WHOLE);
    certifiedAtTheClub();
    await asksOver([1, 5], [3, 6]);
    const lines = question([[1, 4, 5], [3, 4, 6]]);
    expect({ club: [...club.held], row: row.status, asked: asking(), says: lines.map(told), buttons: buttons(KEEP, CHANGE, "Keep mine", "Use theirs", "Certify my card") }, page()).toEqual({
      club: WHOLE, row: "certified", asked: true, says: lines, buttons: [KEEP, CHANGE],
    });
    await pressed(answer);
    expect(now(), page()).toEqual(answer === KEEP ? certified(WHOLE) : opened([5, 4, 6, 4]));
  });

  it("case 7, and the certified card is another one than this page had read: asked once, and not again after Change my card", async () => {
    await open(d, WHOLE);
    theClubPuts(1, 6);
    theClubPuts(4, 7);
    certifiedAtTheClub();
    await asksOver([1, 5]);
    const lines = question([[1, 6, 5]]);
    expect(lines.map(told), page()).toEqual(lines);
    await pressed(CHANGE);
    expect(now(), page()).toEqual(opened([5, 4, 4, 7]));
  });

  it("case 32: the same where the 15 minutes have passed: one button, the certified score stands, and the committee is named", async () => {
    await open(d, WHOLE);
    row.opens = "passed";
    certifiedAtTheClub();
    await asksOver([1, 5]);
    const lines = question([[1, 4, 5]], false);
    expect({ says: lines.map(told), buttons: buttons(KEEP, CHANGE) }, page()).toEqual({ says: lines, buttons: [KEEP] });
    await pressed(KEEP);
    expect(now(), page()).toEqual(certified(WHOLE));
  });

  it("the club takes the certificate off: said once when the card is next opened, with the hole it changed", async () => {
    await opensCertified();
    theClubPuts(3, 7);
    await reload();
    const words = "Your card is not certified now: the club changed hole 3. Check it, then certify it again.";
    expect(told(words)).toBe(words);
    await reload();
    expect(says()).not.toContain("is not certified now");
  });

  it("the player opened it themselves: nothing is said of the club, then or when the card is next opened", async () => {
    await opensCertified();
    await pressed(CHANGE);
    expect(says()).not.toContain("is not certified now");
    await reload();
    expect(screen(), "CONTROL: the card is drawn").toEqual(WHOLE);
    expect(says()).not.toContain("is not certified now");
  });

  /** Certified, and flagged since: the page is opened on it, as after a flag on another phone of theirs. */
  const opensFlagged = async (opens: CardOpens = "approval", held: Card = WHOLE) => {
    await opensCertified(opens);
    expect(flaggedAtTheClub().ok, "CONTROL: flagged").toBe(true);
    club.held = [...held];
    await reload();
  };
  const CERTIFY = "Certify my card";
  const flagged = (card: Card) => ({ club: card, screen: card, asked: false, row: "disputed" });

  it.each([
    { opens: "approval", button: [CHANGE, CERTIFY] },
    { opens: "minutes", button: [CHANGE, CERTIFY] },
    { opens: "passed", button: [CERTIFY] },
    { opens: "file", button: [CERTIFY] },
    { opens: "closed", button: [CERTIFY] },
  ] as { opens: CardOpens; button: string[] }[])("RED: flagged after it was certified, $opens: the ruled words, and the buttons they name", async ({ opens, button }) => {
    await opensFlagged(opens);
    const words = flaggedLine(opens, true);
    expect({ ...now(), says: told(words), button: buttons(CHANGE, CERTIFY), sent: club.carried.length }, page()).toEqual({ ...flagged(WHOLE), says: words, button, sent: 0 });
    expect(says(), "nobody took the certificate off").not.toContain("is not certified now");
  });

  const CLEARED: Card = [4, null, 4, 4];
  const CLEARED_THIRD: Card = [4, 4, null, 4];

  it("case 56: flagged, and the committee has cleared a hole of it: nobody is told to certify it, and there is no button that would", async () => {
    await opensFlagged("passed", CLEARED);
    const words = flaggedLine("passed", false);
    expect({ says: told(words), right: says().includes("right after all"), button: buttons(CHANGE, CERTIFY) }, page()).toEqual({ says: words, right: false, button: [] });
  });

  it.each(["approval", "minutes"] as CardOpens[])("case 55, %s: the same while it still opens: it names Change my card and nothing else, and that opens it with the hole blank", async (opens) => {
    await opensFlagged(opens, CLEARED);
    const words = "Flagged as wrong. It stays off the leaderboard until this is settled. Press Change my card to put a score right.";
    expect({ says: told(words), others: /right after all|the committee settles it/.test(says()), button: buttons(CHANGE, CERTIFY) }, page()).toEqual({ says: words, others: false, button: [CHANGE] });
    await pressed(CHANGE);
    expect({ ...now(), says: told(CARD_OPENED_WORDS), button: buttons(CHANGE, CERTIFY) }, page()).toEqual({ ...opened(CLEARED), says: CARD_OPENED_WORDS, button: [] });
  });

  it("case 36: flagged while it still opens: Change my card opens it, the flag is gone, and the next score goes in", async () => {
    await opensFlagged("minutes");
    await pressed(CHANGE);
    expect({ ...now(), says: told(CARD_OPENED_WORDS), flag: says().includes("Flagged as wrong") }, page()).toEqual({ ...opened(WHOLE), says: CARD_OPENED_WORDS, flag: false });
    await put(1, 5);
    await settle();
    expect(now(), page()).toEqual(opened([5, 4, 4, 4]));
  });

  it("case 37: flagged inside the 15 minutes and Change my card pressed after them: not opened, and still flagged", async () => {
    await opensFlagged("minutes");
    row.opens = "passed";
    await pressed(CHANGE);
    const line = flaggedLine("passed", true);
    expect({ ...now(), says: [told(NOT_OPENED_WORDS.passed), told(line)], button: buttons(CHANGE, CERTIFY) }, page()).toEqual({ ...flagged(WHOLE), says: [NOT_OPENED_WORDS.passed, line], button: [CERTIFY] });
  });

  it.each(["passed", "closed", "minutes"] as CardOpens[])("RED: cases 38, 39 and 42, %s: Certify takes the flag back with nothing saved first, and the card opens as it did before the flag", async (opens) => {
    await opensFlagged(opens);
    const no = row.writeNo;
    await pressed(/Certify my card/);
    expect({ ...now(), says: told(CERTIFIED_LINE[opens]), button: buttons(CHANGE, CERTIFY), sent: club.carried.length, writeNo: row.writeNo }, page()).toEqual({
      ...certified(WHOLE), says: CERTIFIED_LINE[opens], button: opens === "minutes" ? [CHANGE] : [], sent: 0, writeNo: no,
    });
  });

  it("RED: case 45: the desk changed a hole since: nothing is signed, she is shown the hole first, and signs it with her next press", async () => {
    await opensFlagged("passed");
    theClubPuts(3, 5);
    await pressed(/Certify my card/);
    const words = "Your card was changed at the club or on another phone. Hole 3 is now 5. Check it, then certify.";
    expect({ ...now(), says: told(words), signed: club.signed.length, sent: club.carried.length }, page()).toEqual({ ...flagged([4, 4, 5, 4]), says: words, signed: 0, sent: 0 });
    await pressed(/Certify my card/);
    expect({ ...now(), signed: club.signed.length }, page()).toEqual({ ...certified([4, 4, 5, 4]), signed: 1 });
  });

  /**
   * NOTHING IS SAVED BEFORE A FLAG IS TAKEN BACK, AND A SAVE MAY STILL BE OUT (QA, 26 Dec 2026). A 5 was sent and not heard of, the 4 put back,
   * and the page opened again: the 4 goes by itself, for the 5 may still land, on a card that is shut as well. Its answer brings the club's card.
   */
  it("flagged, and Certify is pressed while a save this phone sends by itself is out, whose answer brings the desk's 5 on the 3rd: nothing is signed, she is shown it, and signs it with her next press", async () => {
    const loseAll = async () => {
      for (const s of out()) await doing(s.lose);
    };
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
    theClubPuts(3, 5);
    await press(/Certify my card/);
    expect({ screen: screen(), signed: club.signed.length, out: itself.waiting }, "CONTROL: at the press the 3rd is a 4, and the save is out").toEqual({ screen: WHOLE, signed: 0, out: true });
    await doing(itself.answer);
    await settle();
    const words = "Your card was changed at the club or on another phone. Hole 3 is now 5. Check it, then certify.";
    expect({ ...now(), says: told(words), signed: club.signed.length }, page()).toEqual({ ...flagged([4, 4, 5, 4]), says: words, signed: 0 });
    await pressed(/Certify my card/);
    expect({ ...now(), signed: club.signed.length }, page()).toEqual({ ...certified([4, 4, 5, 4]), signed: 1 });
  });

  it("RED: case 57: her 15 minutes were over when the desk changed the flagged card: certified, it is a new certificate, and the phone says its 15 minutes there and then", async () => {
    await opensFlagged("passed");
    theClubPuts(3, 5);
    await pressed(/Certify my card/);
    expect({ row: row.status, button: buttons(CHANGE, CERTIFY) }, "CONTROL: shown the 5, not signed, and it does not open").toEqual({ row: "disputed", button: [CERTIFY] });
    const no = row.writeNo;
    await pressed(/Certify my card/);
    expect({ ...now(), says: told(CERTIFIED_LINE.minutes), button: buttons(CHANGE, CERTIFY), writeNo: row.writeNo }, page()).toEqual({ ...certified([4, 4, 5, 4]), says: CERTIFIED_LINE.minutes, button: [CHANGE], writeNo: no + 1 });
    // And the button does what the line says.
    await pressed(CHANGE);
    expect({ ...now(), says: told(CARD_OPENED_WORDS) }, page()).toEqual({ ...opened([4, 4, 5, 4]), says: CARD_OPENED_WORDS });
  });

  it("RED: case 76: the same, and the answer to that Certify is lost: pressed again, it is that one certificate, and the phone says that it is certified and opens", async () => {
    await opensFlagged("passed");
    theClubPuts(3, 5);
    await pressed(/Certify my card/);
    club.signs = (shown) => {
      expect(certifiedAtTheClub(shown).ok, "CONTROL: signed at the club").toBe(true);
      throw new TypeError("Failed to fetch");
    };
    await pressed(/Certify my card/);
    const no = row.writeNo;
    expect({ row: row.status, says: says().includes(CERTIFIED_LINE.minutes), button: buttons(CHANGE, CERTIFY) }, "CONTROL: signed, and the page has not heard").toEqual({ row: "certified", says: false, button: [CERTIFY] });
    club.signs = certifiedAtTheClub;
    await pressed(/Certify my card/);
    expect({ ...now(), says: told(CERTIFIED_LINE.minutes), button: buttons(CHANGE, CERTIFY), writeNo: row.writeNo }, page()).toEqual({ ...certified([4, 4, 5, 4]), says: CERTIFIED_LINE.minutes, button: [CHANGE], writeNo: no });
  });

  it("RED: case 76, and never flagged: the answer to Certify is lost, and it is pressed again after the 15 minutes: it is that one certificate, and the phone says that they have passed", async () => {
    row.opens = "minutes";
    await open(d, WHOLE);
    club.signs = (shown) => {
      expect(certifiedAtTheClub(shown).ok, "CONTROL: signed at the club").toBe(true);
      throw new TypeError("Failed to fetch");
    };
    await pressed(/Certify my card/);
    const no = row.writeNo;
    expect({ row: row.status, says: says().includes(CERTIFIED_LINE.minutes), button: buttons(CHANGE, CERTIFY) }, "CONTROL: signed, and the page has not heard").toEqual({ row: "certified", says: false, button: [CERTIFY] });
    row.opens = "passed";
    club.signs = certifiedAtTheClub;
    await pressed(/Certify my card/);
    expect({ ...now(), says: told(CERTIFIED_LINE.passed), button: buttons(CHANGE, CERTIFY), writeNo: row.writeNo }, page()).toEqual({ ...certified(WHOLE), says: CERTIFIED_LINE.passed, button: [], writeNo: no });
  });

  it("RED: case 50: certified and flagged on her other phone, and another score kept on this one: refused, asked about with the certified card first, and the flag stays", async () => {
    await open(d, WHOLE);
    certifiedAtTheClub();
    flaggedAtTheClub();
    await asksOver([1, 5]);
    const lines = question([[1, 4, 5]]);
    expect({ club: [...club.held], row: row.status, asked: asking(), says: lines.map(told), buttons: buttons(KEEP, CHANGE) }, page()).toEqual({ club: WHOLE, row: "disputed", asked: true, says: lines, buttons: [KEEP, CHANGE] });
    await pressed(KEEP);
    const line = flaggedLine("approval", true);
    expect({ ...now(), says: told(line) }, page()).toEqual({ ...flagged(WHOLE), says: line });
  });

  it("CONTROL: case 47: flagged and never certified: its pad is open, a score goes in, the flag stays, and Certify is the one button", async () => {
    await open(d, WHOLE);
    expect(flaggedAtTheClub().ok).toBe(true);
    await reload();
    expect(buttons(CHANGE, CERTIFY)).toEqual([CERTIFY]);
    await put(1, 5);
    await settle();
    expect({ ...now(), stays: says().includes("It stays off the leaderboard") }, page()).toEqual({ ...flagged([5, 4, 4, 4]), stays: false });
  });

  /**
   * WHICH BUTTON IS FILLED, AND THE QUESTION BY ITSELF (the UI/UX Lead's review, 26 Dec 2026). On a flagged card the brightest thing is
   * Change my card: Certify, pressed from habit, takes the flag back. One filled button on a screen, or none.
   */
  it.each([
    { opens: "approval", flag: false, filled: [], then: "" },
    { opens: "passed", flag: false, filled: [], then: "" },
    { opens: "approval", flag: true, filled: [CHANGE], then: "" },
    { opens: "minutes", flag: true, filled: [CHANGE], then: "" },
    { opens: "passed", flag: true, filled: [], then: "" },
    { opens: "closed", flag: true, filled: [], then: "" },
    { opens: "minutes", flag: false, filled: [CERTIFY], then: CHANGE },
    { opens: "minutes", flag: true, filled: [CERTIFY], then: CHANGE },
  ] as { opens: CardOpens; flag: boolean; filled: string[]; then: string }[])("the filled button: $opens, flagged $flag, pressed \"$then\"", async ({ opens, flag, filled, then }) => {
    if (flag) await opensFlagged(opens);
    else await opensCertified(opens);
    if (then) await pressed(then);
    expect(filledButtons(), page()).toEqual(filled);
  });

  it.each([
    { opens: "minutes", was: [CHANGE], both: [CHANGE, CERTIFY] },
    { opens: "passed", was: [], both: [CERTIFY] },
  ] as { opens: CardOpens; was: string[]; both: string[] }[])("flagged, $opens, and the club changed a hole: Certify is the filled one for as long as the line says to certify", async ({ opens, was, both }) => {
    await opensFlagged(opens);
    theClubPuts(3, 5);
    expect(filledButtons(), "CONTROL: nobody has said it here yet").toEqual(was);
    await pressed(/Certify my card/);
    const words = "Hole 3 is now 5. Check it, then certify.";
    expect({ says: told(words), filled: filledButtons(), buttons: buttons(CHANGE, CERTIFY) }, page()).toEqual({ says: words, filled: [CERTIFY], buttons: both });
    await pressed(/Certify my card/);
    expect({ row: row.status, filled: filledButtons() }, page()).toEqual({ row: "certified", filled: [] });
  });

  /** The club's change, said of a card with a hole missing (point 7.1 of the later decision): nothing in it asks her to certify. */
  const NOW_BLANK = "Hole 3 is now blank. Check it.";

  it.each([
    { opens: "minutes", left: [CHANGE] },
    { opens: "passed", left: [] },
  ] as { opens: CardOpens; left: string[] }[])("flagged, $opens, and the hole the club changed is now blank: nobody is told to certify it, and Certify is neither there nor filled", async ({ opens, left }) => {
    await opensFlagged(opens);
    theClubPuts(3, null);
    await pressed(/Certify my card/);
    expect({ ...now(), says: told(NOW_BLANK), certifies: says().includes("then certify"), filled: filledButtons(), buttons: buttons(CHANGE, CERTIFY) }, page()).toEqual({
      ...flagged(CLEARED_THIRD), says: NOW_BLANK, certifies: false, filled: left, buttons: left,
    });
  });

  it("neither certified nor flagged, and the desk has cleared a hole when Certify is pressed: nothing is signed, and nobody is told to certify it", async () => {
    await open(d, WHOLE);
    theClubPuts(3, null);
    await pressed(/Certify my card/);
    expect({ ...now(), says: told(NOW_BLANK), certifies: says().includes("then certify"), buttons: buttons(CHANGE, CERTIFY), signed: club.signed.length }, page()).toEqual({
      ...opened(CLEARED_THIRD), says: NOW_BLANK, certifies: false, buttons: [], signed: 0,
    });
  });

  it("flagged, and another change of the club's is said, which does not ask her to certify: it is still Change my card", async () => {
    await open(d, WHOLE);
    theClubPuts(4, 7);
    certifiedAtTheClub();
    flaggedAtTheClub();
    await asksOver([1, 5]);
    await pressed(KEEP);
    const words = "Hole 4 is now 7. Check it.";
    expect({ ...now(), says: told(words), filled: filledButtons(), buttons: buttons(CHANGE, CERTIFY) }, page()).toEqual({ ...flagged([4, 4, 4, 7]), says: words, filled: [CHANGE], buttons: [CHANGE, CERTIFY] });
  });

  /** What a held card says under the ordinary choice between two scores. */
  const HELD = "This card also changed elsewhere — choose which to keep. Your holes are still on this phone.";
  const saysHeld = () => bare(says()).includes(bare(HELD));
  /** "Something on this card is wrong" is on My card only: the round code's page has no such button. */
  const wrongs = () => phone.box.all().filter((x) => x.nodeName === "BUTTON" && x.textContent.includes("Something on this card is wrong")).length;
  const wrong = d.key === "my card" ? 1 : 0;
  /** The line that says where the card is, and every other one like it. */
  const statusLines = () => phone.box.all().filter((x) => x.getAttribute("role") === "status").map((x) => x.textContent.trim());

  it.each([
    { opens: "approval", flag: false, asks: [KEEP, CHANGE] },
    { opens: "passed", flag: false, asks: [KEEP] },
    { opens: "approval", flag: true, asks: [KEEP, CHANGE] },
    { opens: "passed", flag: true, asks: [KEEP] },
  ] as { opens: CardOpens; flag: boolean; asks: string[] }[])("the question is alone on the screen: $opens, flagged $flag, and what was under it comes back with the answer", async ({ opens, flag, asks }) => {
    await open(d, WHOLE);
    row.opens = opens;
    certifiedAtTheClub();
    if (flag) flaggedAtTheClub();
    await asksOver([1, 5]);
    expect({ asked: asking(), held: saysHeld(), buttons: buttons(KEEP, CHANGE, CERTIFY), wrongs: wrongs(), filled: filledButtons() }, page()).toEqual({ asked: true, held: false, buttons: asks, wrongs: 0, filled: [KEEP] });
    expect(statusLines(), "the line itself stays, empty, for a reader to hear what comes next").toContain("");
    await pressed(KEEP);
    expect({ ...now(), certifies: buttons(CERTIFY).length, wrongs: wrongs() }, page()).toEqual({ ...(flag ? flagged(WHOLE) : certified(WHOLE)), certifies: flag ? 1 : 0, wrongs: flag ? 0 : wrong });
  });

  /** Who has the keyboard: the question itself, a control by its words, or nobody (the pressed key has gone from the page). */
  const keyboard = () => {
    const on = phone.box.ownerDocument.activeElement;
    return on === null ? "nobody" : on.getAttribute("role") === "alertdialog" ? "the question" : on.textContent.trim();
  };

  it("the question opens and nobody has the keyboard: the question is given it, once, and the page is not scrolled for it", async () => {
    await open(d, WHOLE);
    certifiedAtTheClub();
    expect(keyboard(), "CONTROL").toBe("nobody");
    const focus = vi.spyOn(Object.getPrototypeOf(phone.box) as Pressable, "focus");
    await asksOver([1, 5]);
    const given = [...focus.mock.calls];
    focus.mockRestore();
    expect({ asked: asking(), keyboard: keyboard(), given }, page()).toEqual({ asked: true, keyboard: "the question", given: [[{ preventScroll: true }]] });
  });

  it("the question opens while somebody is on a control: it stays theirs", async () => {
    await open(d, WHOLE);
    certifiedAtTheClub();
    const theirs = phone.find("a control that stays", (x) => ["BUTTON", "SUMMARY"].includes(x.nodeName) && ["Sign out", "Rules"].includes(x.textContent.trim()));
    theirs.focus();
    await asksOver([1, 5]);
    expect({ asked: asking(), there: phone.box.all().includes(theirs), keyboard: keyboard() }, page()).toEqual({ asked: true, there: true, keyboard: theirs.textContent.trim() });
  });

  it("the question is drawn again after a press that reached nobody: it does not take the keyboard a second time", async () => {
    await open(d, WHOLE);
    certifiedAtTheClub();
    await asksOver([1, 5]);
    phone.box.ownerDocument.activeElement = null;
    await press(CHANGE);
    await doing((await nextOut()).lose);
    await wait(500);
    expect({ says: told(CARD_NOT_REACHED_WORDS), asked: asking(), keyboard: keyboard() }, page()).toEqual({ says: CARD_NOT_REACHED_WORDS, asked: true, keyboard: "nobody" });
  });

  it("the page is loaded again under the question over a flagged card: asked again, alone, and kept it is still flagged", async () => {
    await open(d, WHOLE);
    certifiedAtTheClub();
    flaggedAtTheClub();
    await asksOver([1, 5]);
    await reload();
    await settle();
    expect({ asked: asking(), held: saysHeld(), buttons: buttons(KEEP, CHANGE, CERTIFY), filled: filledButtons() }, page()).toEqual({ asked: true, held: false, buttons: [KEEP, CHANGE], filled: [KEEP] });
    await pressed(KEEP);
    expect({ ...now(), filled: filledButtons() }, page()).toEqual({ ...flagged(WHOLE), filled: [CHANGE] });
  });

  it("CONTROL: two scores on a card nobody has certified: the ordinary choice keeps its sentence, Certify and the way to say it is wrong", async () => {
    await open(d, WHOLE);
    theClubPuts(1, 6);
    await asksOver([1, 5]);
    expect({ asked: asking(), held: saysHeld(), buttons: buttons(KEEP, CHANGE, CERTIFY), wrongs: wrongs() }, page()).toEqual({ asked: true, held: true, buttons: [CERTIFY], wrongs: wrong });
  });

  it("the club said that the round was deleted: that is still said while the question over a certified card is up", async () => {
    const DELETED = `${ROUND_DELETED_HEADING} ${ROUND_DELETED_LINE}`;
    await open(d, WHOLE);
    await put(1, 5);
    const save = await nextOut();
    await doing(() => save.refuse(ROUND_DELETED_LINE));
    await wait(500);
    expect(told(DELETED), "CONTROL: said with no question up").toBe(DELETED);
    certifiedAtTheClub();
    await pressed(/Certify my card/);
    expect({ asked: asking(), says: told(DELETED), buttons: buttons(KEEP, CHANGE, CERTIFY) }, page()).toEqual({ asked: true, says: DELETED, buttons: [KEEP, CHANGE] });
  });
});

describe("a card confirmed by round code on a phone that follows the group", () => {
  aFreshPhoneForEachRow();
  aClubThatReadsTheOrder();
  const GROUP = { title: "Group 1", me: "ann", members: [{ id: "ann", name: "Ann Zz" }, { id: "ben", name: "Ben Zz" }], keeperId: "ben", keeperName: "Ben Zz", epoch: null };

  it("RED: the page was opened before any score was in, and the scorer has entered them since: that phone keeps no card, so it does not take the empty one for the card that was certified", async () => {
    club.part = (given) => (given.part === "follow" ? <EndCheckPanel check={given.check as EndCheckView} onSigned={given.onSigned as (writeNo?: number) => void} /> : null);
    await open(ROUND_CODE_IN_ORDER, WHOLE);
    const check: EndCheckView = { kind: "card", drawnFor: { stageId: "s1", playerId: "ann" }, complete: true, status: "entered", disputable: false, revision: cardRevision(WHOLE) };
    await backTo(byRoundCode({ group: GROUP, endCheck: check, card: [null, null, null, null] }));
    await pressed(/Confirm my card/);
    expect({ row: row.status, says: told(FOLLOWER_CERTIFIED_LINE) }, "CONTROL: certified, and it says so").toEqual({ row: "certified", says: FOLLOWER_CERTIFIED_LINE });
    // The desk changes the 3rd, and the certificate comes off. Then the same phone is opened on Ann's own card.
    theClubPuts(3, 5);
    await reload();
    expect(now(), "CONTROL: her own card is drawn, and it is not certified").toEqual(opened([4, 4, 5, 4]));
    // With the empty card taken for the certified one, it said that the club changed holes 1 to 4.
    expect(says(), page()).not.toContain("is not certified now");
  });
});

describe("Something on this card is wrong, pressed on My card", () => {
  aFreshPhoneForEachRow();
  aClubThatReadsTheOrder();
  const flag = async () => {
    await press(/Something on this card is wrong/);
    await pressed(/Flag it/);
  };

  it("RED: case 34: on a certified card: it stays shut, and says so at once in the words for it", async () => {
    await open(MY_CARD_IN_ORDER, WHOLE);
    row.opens = "passed";
    certifiedAtTheClub();
    await reload();
    await flag();
    const words = flaggedLine("passed", true);
    expect({ ...now(), says: told(words), button: buttons(CHANGE, "Certify my card") }, page()).toEqual({ club: WHOLE, screen: WHOLE, asked: false, row: "disputed", says: words, button: ["Certify my card"] });
  });

  it("CONTROL: on a card nobody has certified: the words it always had, and its pad is open", async () => {
    await open(MY_CARD_IN_ORDER, WHOLE);
    await flag();
    const words = "Flagged as wrong. The committee won’t accept it until it’s sorted.";
    expect(told(words), page()).toBe(words);
    await put(1, 5);
    await settle();
    expect(now(), page()).toEqual({ club: [5, 4, 4, 4], screen: [5, 4, 4, 4], asked: false, row: "disputed" });
  });
});

/** Score entry, on Ann's card. `status`: as the page was drawn. */
const desk = (isStaff: boolean): Door => ({
  ...DESK_SAVED,
  screen: () => (
    <StrokePlayEntry
      pars={[4, 4, 4, 4]} strokeIndex={[1, 2, 3, 4]} holes={4} yards={[]} stageId="s1" isStaff={isStaff} players={[{ id: "ann", name: "Ann Zz", handicap: 0 }] as never}
      cardsByPlayer={{ ann: club.held.map((v) => (v === null ? null : holedIn(v as number))) }} writeNoByPlayer={{ ann: row.writeNo }} cardStatus={{ ann: row.status }}
    />
  ),
});

describe("a certified card at Score entry", () => {
  aFreshPhoneForEachRow();
  aClubThatReadsTheOrder();

  it("the desk is asked before it changes one, and yes changes that card and takes the certificate off", async () => {
    row.staff = true;
    await open(desk(true), WHOLE);
    certifiedAtTheClub();
    await reload();
    await enter(3, 5);
    await settle();
    expect({ ...now(), says: [told("Hole 3. Certified card: 4. Entered here: 5."), told(DESK_CHANGES_CERTIFIED)], buttons: buttons(KEEP, "Change it") }, page()).toEqual({
      club: WHOLE, screen: [4, 4, 5, 4], asked: true, row: "certified", says: ["Hole 3. Certified card: 4. Entered here: 5.", DESK_CHANGES_CERTIFIED], buttons: [KEEP, "Change it"],
    });
    expect(says(), "it was certified when the page was drawn").not.toContain(DESK_CERTIFIED_SINCE);
    await pressed("Change it");
    expect({ ...now(), said: said() }, page()).toEqual({ ...opened([4, 4, 5, 4]), said: [undefined, "change"] });
  });

  it("certified after the desk opened it: nothing is saved, and it says so before it asks; kept, the certified card is on the screen", async () => {
    row.staff = true;
    await open(desk(true), WHOLE);
    certifiedAtTheClub();
    await enter(3, 5);
    await settle();
    expect({ row: row.status, club: [...club.held], says: told(DESK_CERTIFIED_SINCE) }, page()).toEqual({ row: "certified", club: WHOLE, says: DESK_CERTIFIED_SINCE });
    await pressed(KEEP);
    expect(now(), page()).toEqual(certified(WHOLE));
  });

  it("a player at Score entry is told to press Change my card, and is given the way to it", async () => {
    await open(desk(false), WHOLE);
    certifiedAtTheClub();
    await enter(3, 5);
    await settle();
    const way = phone.box.all().filter((x) => x.nodeName === "A" && x.textContent === "Open My card").map((x) => x.getAttribute("href"));
    expect({ row: row.status, club: [...club.held], hole: screen()[2], says: told(CERTIFIED_CARD_REFUSAL), way, asked: buttons(KEEP, "Change it") }, page()).toEqual({
      row: "certified", club: WHOLE, hole: 5, says: CERTIFIED_CARD_REFUSAL, way: ["/me/card?round=s1"], asked: [],
    });
  });
});
