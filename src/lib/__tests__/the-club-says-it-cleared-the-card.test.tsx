import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CardConflict } from "@/components/CardConflict";
import { clearedByTheClubWords } from "@/lib/domain/card-write";
import { holedIn } from "@/lib/domain/phone-card";
import { readSource } from "./source";

/**
 * A CARD THE CLUB CLEARED WITH ITS ROUND IS SAID SO ON THE PHONE (Golf ruling 6, 25 Dec 2026; serious row 49).
 *
 * The club refuses a score from before its Clear and says why in one ruled sentence (`clearedByTheClubWords`). The phone had
 * the sentence in its answer and put the two figures to the player under its own words: "Somebody else, usually the committee,
 * changed a score on this card that is different from yours." Nobody had changed a score: the club had cleared the round.
 *
 * So where the answer says the club cleared the holes (`clearedByTheClub`), the chooser's body is the club's sentence. Its
 * columns and its buttons are as ever, and the phone makes no words of its own.
 *
 * Each row says RED (wrong when written, by reading) or CONTROL (right then, and still to be right).
 */
const MINE = [null, null, null, holedIn(4)];
const THEIRS = [null, null, null, null];
const SAID = clearedByTheClubWords([{ index: 3, mine: 4, now: null }], 1);
const OWN = "Somebody else, usually the committee, changed a score";

const shown = (said?: string, kind?: "conflict" | "recovered") =>
  renderToStaticMarkup(<CardConflict mine={MINE} theirs={THEIRS} pars={[4, 4, 4, 4]} onKeepMine={() => {}} onTakeTheirs={() => {}} said={said} kind={kind} />)
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");

describe("the chooser says what the club said, where the club cleared the holes with the round", () => {
  it("CONTROL: the ruled sentence names the hole", () => {
    expect(SAID).toMatch(/\bhole 4\b/i);
  });

  it("RED: the body is the club's sentence, and not the chooser's own", () => {
    const page = shown(SAID);
    expect(page, "the club's sentence is not on the chooser").toContain(SAID);
    expect(page, "the player is told somebody else changed a score, when the club cleared the round").not.toContain(OWN);
  });

  it("RED: the columns and the buttons are as ever", () => {
    const page = shown(SAID);
    for (const word of ["Mine", "Theirs", "Keep mine", "Use theirs"]) expect(page, word).toContain(word);
  });

  it("CONTROL: with no sentence from the club, the chooser says its own", () => {
    const page = shown();
    expect(page).toContain(OWN);
    expect(page).not.toContain(SAID);
  });

  it("CONTROL: holes found on the phone and never sent are still said as that", () => {
    const page = shown(SAID, "recovered");
    expect(page).not.toContain(SAID);
    expect(page).toContain("Send these holes");
  });
});

describe("the sentence comes from the club's answer, and the phone makes none", () => {
  const hook = readSource("src/components/useClubCard.ts");

  it("RED: the question carries the club's words only where its answer says the club cleared the holes", () => {
    expect(hook).toMatch(/!res\.ok && res\.clearedByTheClub \? res\.conflict\.words : undefined/);
    expect(hook).toMatch(/\.\.\.\(clubSaid \? \{ said: clubSaid \} : \{\}\)/);
  });

  it("RED: both cards a player keeps hand the club's words on, and the chooser of each is given them", () => {
    // A refusal over a certified card has its own words (`refused`), and says nothing of a clear.
    expect(readSource("src/components/PlayerCard.tsx")).toMatch(/words: res\.refused \?\? res\.conflict\.words/);
    expect(readSource("src/components/PlayerCard.tsx")).toMatch(/said: question\?\.said/);
    expect(readSource("src/components/PlayCardStep.tsx")).toMatch(/words: res\.error/);
    expect(readSource("src/components/PlayCardStep.tsx")).toMatch(/said=\{question\?\.said\}/);
  });

  it("CONTROL: no phone screen holds the sentence itself", () => {
    for (const file of ["src/components/CardConflict.tsx", "src/components/useClubCard.ts", "src/components/PlayerCard.tsx", "src/components/PlayCardStep.tsx"]) {
      expect(readSource(file), file).not.toMatch(/cleared your card/i);
    }
  });
});
