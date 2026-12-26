import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
// First, before any screen: the stand-ins are there.
import { aFreshPhoneForEachRow, asking, club, DESK_SAVED, doing, end, enter, nextOut, open, out, phone, press, put, reload, says, screen, settle, wait, type Card, type Door } from "./lost-score-doors";
import { aClubThatReadsTheOrder, certifiedAtTheClub, CLOSED_WORDS, MY_CARD_IN_ORDER, posted, ROUND_CODE_IN_ORDER, row, theClubPuts } from "./ordered-doors";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import {
  CARD_NOT_REACHED_WORDS, CARD_OPENED_WORDS, CERTIFIED_CARD_REFUSAL, CERTIFIED_LINE, DESK_CERTIFIED_SINCE, DESK_CHANGES_CERTIFIED, NOT_OPENED_WORDS, type CardOpens,
} from "@/lib/domain/card-approval";
import { holedIn } from "@/lib/domain/phone-card";

/**
 * CHANGE MY CARD (the ruling on a signed card and its later decision, 26 Dec 2026). A certified card is changed by no save. Its player
 * opens it with one button, until the committee approves it where staff approve, and for 15 minutes where nobody does; the desk is
 * asked, and says yes to its own question. Nobody is refused without words that say what to do and somebody or something that can.
 *
 * The screens are the real ones, and the club's answer is the app's own rule (`certificateAfter`). The time is the club's: here it is
 * `row.opens`, and no page works it out. `change-my-card.audit` asks the same of real rows and of the clock.
 * Four holes, par 4, every one a 4.
 */
vi.mock("next/link", () => ({ default: (p: { href: string; children: ReactNode }) => <a data-href={p.href}>{p.children}</a> }));

const WHOLE: Card = [4, 4, 4, 4];
const CHANGE = "Change my card";
const KEEP = "Keep the certified card";
const bare = (words: string) => words.replace(/\s+/g, "");
/** The sentence, where the page says it; else everything the page does say, so that a red prints it. */
const told = (words: string) => (bare(says()).includes(bare(words)) ? words : says().replace(/\s+/g, " ").trim());
const page = () => `the page says: "${says().replace(/\s+/g, " ").trim()}"`;
/** Which of these buttons the page has, in the order it draws them. */
const buttons = (...names: string[]) => phone.box.all().filter((x) => x.nodeName === "BUTTON").map((x) => x.textContent.trim()).filter((said) => names.includes(said));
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

  it("case 3: no signal: the page says that it is still certified, nothing goes later by itself, and the button is there to press again", async () => {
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

  it("the club opened it and the answer was lost: pressed again, the card is open, with nothing else changed", async () => {
    await opensCertified();
    await press(CHANGE);
    const save = await nextOut();
    await doing(save.arrive);
    await doing(save.lose);
    await wait(500);
    await pressed(CHANGE);
    expect({ ...now(), says: told(CARD_OPENED_WORDS) }, page()).toEqual({ ...opened(WHOLE), says: CARD_OPENED_WORDS });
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
    const way = phone.box.all().filter((x) => x.nodeName === "A" && x.textContent === "Open My card").map((x) => x.getAttribute("data-href"));
    expect({ row: row.status, club: [...club.held], hole: screen()[2], says: told(CERTIFIED_CARD_REFUSAL), way, asked: buttons(KEEP, "Change it") }, page()).toEqual({
      row: "certified", club: WHOLE, hole: 5, says: CERTIFIED_CARD_REFUSAL, way: ["/me/card?round=s1"], asked: [],
    });
  });
});
