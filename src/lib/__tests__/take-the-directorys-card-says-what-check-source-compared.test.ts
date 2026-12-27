import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { afterKeepWords } from "@/lib/domain/card-corrected-words";
import { readSource } from "./source";
import { noticeSaveShows, noticeTakeShows } from "./the-notice-take-shows";

/**
 * TAKE THE DIRECTORY'S CARD SAYS WHAT CHECK SOURCE COMPARED, AND NEVER READS IT OFF THE LIBRARY ROW AT THE PRESS (D19-UNTOUCHED-BOX;
 * the Golf Product Lead's ruling "Two more, 23 Dec", section 1: "The press must carry the club's pars and stroke indexes that Check
 * source compared (required, as Piece D 8)"). Row LB-S0, the caller's half of LB-S1 to LB-S4
 * (`a-press-that-saw-the-card-is-never-told-card-changed.audit.test.ts`). Written by the Test Engineer, not the builder.
 *
 * `applySourceCard` writes all eighteen pars and stroke indexes (rule 2). A door that judges what was seen stores a press that says
 * nothing of it as every press was stored before, so a screen that forgets is not refused: the comparison drawn ten minutes ago goes
 * over another organizer's correction without a word. And what was seen is the card Check source COMPARED, never the library's row
 * as last drawn (`c.pars`): a redraw brings another organizer's card into that row while the list of differences still shows the old
 * one, and the press would then say it saw a card nobody compared.
 *
 * BUILT TO THE PRINCIPAL ENGINEER'S DESIGN of 23 Dec: the press's own trailing argument, `{ saw: compared }`, as
 * `a-press-says-what-it-saw.ts` has it for a door with positional arguments, `compared` the card `checkCourseAgainstSource` handed
 * back. Red on 0fea44f2b: the one call (`CourseLibrary.tsx`) said nothing of what was compared.
 */

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "__tests__" || name === "node_modules" ? [] : walk(p);
    return /\.(ts|tsx)$/.test(p) && !p.endsWith(".d.ts") ? [p.replace(/\\/g, "/")] : [];
  });

/** From the opening bracket at `from` to the one that closes it. */
const bracketed = (src: string, from: number): string => {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    if ("{([".includes(src[i])) depth++;
    else if ("})]".includes(src[i]) && --depth === 0) return src.slice(from, i + 1);
  }
  return src.slice(from);
};

type Call = { file: string; args: string; at: number };
/** Every call of the door in `src` (its definition is not a call), with its argument text. */
const callsOf = (file: string, src: string): Call[] =>
  [...src.matchAll(/(?<![\w.$])applySourceCard\(/g)]
    .filter((m) => !/function\s+$/.test(src.slice(Math.max(0, m.index! - 12), m.index!)))
    .map((m) => ({ file, args: bracketed(src, m.index! + "applySourceCard".length).slice(1, -1), at: m.index! }));

/** The call's own arguments, and for each name it passes, the `const <name> = …` written before it in the file. */
function pressText(src: string, call: Call): string {
  const before = src.slice(0, call.at);
  const names = new Set([...call.args.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)(?![\w$])/g)].map((m) => m[1]));
  const defined = [...names].flatMap((name) => {
    const at = before.lastIndexOf(`const ${name} = `);
    return at < 0 ? [] : [src.slice(at, Math.min(call.at, at + 600))];
  });
  return [call.args, ...defined].join("\n");
}

/** The screens and the actions, as `every-caller-of-a-seen-door-says-what-it-saw.test.ts` sweeps them. */
const SCOPE = ["src/components", "src/app"];
const calls = SCOPE.flatMap(walk).flatMap((file) => callsOf(file, readSource(file)));

describe("every press of Take the directory's card says what Check source compared (Two more, 1; LB-S0)", () => {
  it("CONTROL: the sweep finds the Take the directory's card press on the course library", () => {
    expect(calls.map((c) => c.file), "no call of applySourceCard was found, so the sweep below proves nothing").toContain("src/components/CourseLibrary.tsx");
  });

  it("LB-S0 each call carries `saw`: the club's pars and stroke indexes as Check source compared them", () => {
    const blind = calls.filter((c) => !/\bsaw\b/.test(pressText(readSource(c.file), c))).map((c) => `${c.file}: applySourceCard(${c.args})`);
    expect(blind, "Take the directory's card is pressed saying nothing of the card Check source compared").toEqual([]);
  });

  it("LB-S0b what each call says it saw is never the library row as last drawn (`c.pars`, `course.strokeIndex`)", () => {
    const offTheRow = calls
      .filter((c) => /\b(c|course|row)\.(pars|strokeIndex)\b/.test(pressText(readSource(c.file), c)))
      .map((c) => `${c.file}: applySourceCard(${c.args})`);
    expect(offTheRow, "the card seen is read off the library row at the press, which a redraw has already moved").toEqual([]);
  });
});

/*
 * THE SCREEN'S HALF OF LB-S3 AND LB-S3b (Golf, "Check source wording, 23 Dec"): a rule 4 answer (`already: true`) is one sentence
 * for both ways of getting there, a resend after a lost answer or another organizer who took the card first, because the door
 * cannot tell them apart. So it claims neither: no "now", no "marked as checked by you", and nothing of what `afterKeepWords` says of the
 * rounds that keep their card (this press kept or re-scored nothing). Where the directory has no stroke index the existing sentence
 * is already true of both and stays, without the keep-history tail. The screen's own expression is run (`the-notice-take-shows.ts`).
 */
describe("Take the directory's card, answered 'already held': the screen claims no change it did not make (Check source wording, 23 Dec)", () => {
  const straight = (s: string) => s.replace(/[\u2018\u2019]/g, "'");
  const ALREADY = "Brackenholm already matches the directory. Nothing was changed.";
  const NO_INDEX = "Brackenholm has the directory's pars. The directory has no stroke index for it, so yours is kept.";
  const PRESSES = [undefined, "keep-history", "rescore"] as const;

  for (const played of PRESSES) {
    it(`LB-S3s already held, pressed ${played ?? "first (ask)"}: exactly "${ALREADY}"`, () => {
      const notice = straight(noticeTakeShows({ already: true }, played, "Brackenholm"));
      expect(notice, "a press that wrote and stamped nothing claims a change, a check or a kept card").toBe(ALREADY);
      expect(notice).not.toMatch(/\bnow\b/);
      expect(notice).not.toMatch(/checked by you/);
      expect(notice).not.toContain(afterKeepWords({ kept: true }));
    });

    it(`LB-S3s-i already held, the directory with no stroke index, pressed ${played ?? "first (ask)"}: the no-index sentence and no keep-history tail`, () => {
      const notice = straight(noticeTakeShows({ already: true, keptOwnIndex: true }, played, "Brackenholm"));
      expect(notice, "the no-index sentence is not said whole, or carries a tail this press did nothing for").toBe(NO_INDEX);
    });
  }

  it("LB-S3s CONTROL a press that wrote the card still says it now matches, and is marked as checked by you", () => {
    expect(straight(noticeTakeShows({}, undefined, "Brackenholm"))).toBe("Brackenholm now matches the directory, and is marked as checked by you.");
  });

  it("LB-S3s CONTROL a press that wrote the card with keep history chosen still says the rounds played keep their card, with or without the directory's index", () => {
    expect(straight(noticeTakeShows({ kept: true }, "keep-history", "Brackenholm"))).toBe(
      "Brackenholm now matches the directory. Every round with a score in it keeps the card it was scored on.",
    );
    expect(straight(noticeTakeShows({ keptOwnIndex: true, kept: true }, "keep-history", "Brackenholm"))).toBe(
      `${NO_INDEX} Every round with a score in it keeps the card it was scored on.`,
    );
  });

  /** Golf ruling, 24 Dec 2026, batch b, row 1: said only where the door answers that this press kept a round on its old card. */
  it("keep history chosen and no round kept by this press: nothing is said of a kept card, with or without the directory's index", () => {
    expect(straight(noticeTakeShows({}, "keep-history", "Brackenholm"))).toBe("Brackenholm now matches the directory.");
    expect(straight(noticeTakeShows({ keptOwnIndex: true }, "keep-history", "Brackenholm"))).toBe(NO_INDEX);
    expect(straight(noticeTakeShows({ stillToPlay: true }, "keep-history", "Brackenholm"))).toBe(
      "Brackenholm now matches the directory. Rounds still to play use the corrected card.",
    );
  });
});

/*
 * SAVE COURSE'S HALF OF THE SAME (the review of the join, 23 Dec, finding 1): "keep history" answered for a card another desk had
 * already saved as sent. This press wrote nothing, so it kept no round on its old card, and the other desk may have re-scored them.
 */
describe("Save course, answered 'already held': the screen does not say the scored rounds kept their card", () => {
  for (const played of [undefined, "keep-history", "rescore"] as const) {
    it(`LB-K3s already held, pressed ${played ?? "first (ask)"}: saved to the library, and nothing said of a kept card`, () => {
      expect(noticeSaveShows({ already: true }, played, "Brackenholm"), "a press that wrote nothing claims the scored rounds kept their card").toBe(
        "Brackenholm saved to the club library.",
      );
    });
  }

  it("LB-K3s CONTROL a press that wrote the card with keep history chosen still says the rounds played keep their card", () => {
    expect(noticeSaveShows({ kept: true }, "keep-history", "Brackenholm")).toBe("Brackenholm updated. Every round with a score in it keeps the card it was scored on.");
  });

  it("keep history chosen and no round kept by this press, which wrote something else: updated, and nothing said of a kept card", () => {
    expect(noticeSaveShows({}, "keep-history", "Brackenholm")).toBe("Brackenholm updated.");
  });
});
