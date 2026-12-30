import { existsSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DAY_PARTS } from "../guide-day-parts";
import { GUIDE_STEPS } from "../guide-steps";
import { REDESIGN_GUIDE } from "../guide/redesign";
import { FAQ, type FaqContext } from "../landing/faq";
import { editionFor } from "../landing/edition";
import { featureGroups } from "../landing/features";
import { landingPrices } from "../landing/pricing";
import { parsePricingOverrides, PLANS } from "../plans";
import { PLAYER_HELP_TOPICS } from "../player-help";
import { readSource } from "./source";

/**
 * NOTHING THE CLUB READS OFFERS WHAT IS HELD (29 Dec 2026, `held-for-later`): the landing page's features, the FAQ, the prices, the
 * organizer's guide and the player's Help. While score files are held none of them says scores come in from a file; while league play-offs are
 * held none says a league has them. Each half reads its own constant and lets go when that door is opened: the words come back with it.
 *
 * A play-off for a tie, for a cut or for third place, a members' or an entry list from a spreadsheet, and results sent out as one, are other
 * things: they work, and the last rows hold them where they are.
 */
const FLAGS = join(process.cwd(), "src/lib/domain/held-for-later.ts");
/** As shipped until the file is there to be asked. */
const heldNow = (name: string) => !existsSync(FLAGS) || !new RegExp(`\\b${name}\\s*(?::\\s*boolean\\s*)?=\\s*false\\b`).test(readSource("src/lib/domain/held-for-later.ts"));
const FILES_HELD = heldNow("SCORE_FILES_HELD");
const PLAYOFFS_HELD = heldNow("LEAGUE_PLAYOFFS_HELD");

const ctx: FaqContext = { prices: landingPrices(editionFor("US"), parsePricingOverrides(null)), email: null, launch: "live" };
const plain = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&rsquo;/g, "’").replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
const questions = FAQ.flatMap((g) => g.items.map((i) => ({ id: i.id, words: plain(`${i.q} ${renderToStaticMarkup(<>{i.a(ctx)}</>)}`) })));

/** Every string inside a value, however deep. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) strings(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) strings(v, out);
  return out;
}
const guide = strings([GUIDE_STEPS, DAY_PARTS, REDESIGN_GUIDE]);
const features = strings([featureGroups({ localGolf: true }), featureGroups({ localGolf: false })]);
const READ: Record<string, string[]> = {
  "the landing page's features": features,
  "the FAQ": questions.map((q) => q.words),
  "the prices": strings(PLANS),
  "the guide": guide,
  "the player's Help": strings(PLAYER_HELP_TOPICS),
};

/** Words that offer a file of scores, or a league's play-offs. */
const A_SCORE_FILE = /import(ing|ed|s)? (the )?scores?\b|\bscores? import|import the same way|scores? [^.]{0,40}(spreadsheet|from a file)|\bnor does a file\b|\bfile of (cards|scores|results|who won)/i;
const A_LEAGUE_PLAYOFF = /league play-?off|play-?off (meeting|hole|seeding|week|size)|per club, play-?offs|top 2, 4 or 8|play-?offs are headed|draw(ing)? the play-?offs|until they do — nobody is sent through|settings and a play-?off result/i;
const offering = (words: RegExp) => Object.entries(READ).flatMap(([where, said]) => said.filter((s) => words.test(s)).map((s) => `${where}: ${words.exec(s)![0]}`));

describe("CONTROL: the rows read what they say they read", () => {
  it("each place has words, and every question its answer", () => {
    for (const [where, said] of Object.entries(READ)) expect(said.length, where).toBeGreaterThan(5);
    expect(questions.filter((q) => q.words.length < 40).map((q) => q.id)).toEqual([]);
    expect(questions.find((q) => q.id === "interclub")!.words).toContain("clubs as flights");
  });

  it("the patterns find the words they are for", () => {
    for (const s of ["[[Import scores]] from a spreadsheet", "Score import from a spreadsheet", "Team rounds import the same way, gross only"]) expect(s).toMatch(A_SCORE_FILE);
    for (const s of ["pairs per club, play-offs", "whether the top 2, 4 or 8 play off", "what if a play-off meeting ends level?"]) expect(s).toMatch(A_LEAGUE_PLAYOFF);
  });
});

describe.runIf(FILES_HELD)("while score files are held", () => {
  it("no place offers one", () => {
    expect(offering(A_SCORE_FILE)).toEqual([]);
  });

  it("the guide says how many cards go in instead", () => {
    expect(guide).toContain(
      "Many cards to put in: enter them one at a time here, or let players keep and certify their own on a phone. One press of [[Approve N clean cards]] takes the certified ones. In a round where each player has a card, choose **Whole field**: one you type waits under **Needs attention**, and you press [[Approve anyway]] on it.",
    );
    expect(guide).toContain("**Many cards.** Enter them one at a time. On a round where each player has a card, one you type waits under **Needs attention** until you press [[Approve anyway]] on it.");
    expect(guide.some((s) => s.includes("nothing a player sends changes it. A hole or a score from a phone"))).toBe(true);
    expect(guide.some((s) => s.includes("so Score entry is read-only: **Clear scores** is gone,"))).toBe(true);
  });
});

describe.runIf(PLAYOFFS_HELD)("while league play-offs are held", () => {
  it("no place offers them", () => {
    expect(offering(A_LEAGUE_PLAYOFF)).toEqual([]);
  });

  it("the landing page and the FAQ say what a league is without them", () => {
    expect(features).toContain("match play, holes won, Nassau — pairs per club");
    expect(questions.map((q) => q.id)).not.toContain("playoff");
    const interclub = questions.find((q) => q.id === "interclub")!.words;
    expect(interclub).toContain("Clubs level on points share the place; your own tie-break chain sets the order they’re listed in.");
    expect(interclub).not.toMatch(/alphabet/i);
  });

  it("the guide says the table decides, and what a copied final's week becomes", () => {
    const says = (words: string) => expect(guide.some((s) => s.includes(words)), words).toBe(true);
    says("or a Nassau — and how many pairs a club puts up. The season table decides the league.");
    says("The confirm names any payments already recorded, which a clear leaves as they are.");
    says("and the league settings are shut too,");
    says("once every four-ball in it is finished, not when it is drawn. A four-ball nobody has started");
    expect(guide).toContain("Copied a league that had a final? Its week comes over as an ordinary week that counts in the table. Delete it if you do not want it.");
  });
});

describe("CONTROL: what works is still said", () => {
  it("an entry list from a spreadsheet and results sent out as one", () => {
    expect(features).toContain("Roster import from a spreadsheet");
    expect(features).toContain("Reports and CSV export");
    expect(questions.find((q) => q.id === "export")!.words).toContain("Export results as a spreadsheet file");
  });

  it("a play-off at a cut, for third place and for first", () => {
    expect(questions.find((q) => q.id === "cut")!.words).toContain("a play-off, or a countback");
    for (const words of ["[[Record the play-off]]", "The play-off for third has its own card", "[[Settled by a play-off?]]"]) expect(guide.some((s) => s.includes(words)), words).toBe(true);
  });
});
