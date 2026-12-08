/**
 * THE STANDARD SET-UP PROOF'S OWN ARITHMETIC AND CHECKS (QA test plan "under 10 presses", 8 Dec 2026), kept out of the
 * spec so a unit test can prove each one FAILS on a wrong event (`src/lib/__tests__/standard-setup-proof.test.ts`).
 *
 * Nothing here imports the app. Every figure is worked from the Rules of Golf by a route the app does not take: whole
 * numbers in 1,130ths of a stroke, the allowance taken of the UNROUNDED course handicap and rounded once, a half up
 * (Rules of Handicapping 6.1a, 6.2a and Appendix C). The table the QA Director wrote by hand is kept as a LITERAL beside
 * the working, and the unit test holds the two to each other, so neither can drift alone.
 *
 * Invented names only (CLAUDE.md, hard rule 2): the club, its course and its eight members are made up.
 */

/** The club's home course card: par 72, hole 1 a par 4 at stroke index 7 (the plan's Q6). */
export const CARD_PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5] as const;
export const CARD_SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14] as const;

/** The club's one competition tee (Course Rating 71.3, Slope 128, par 72). */
export const COMPETITION_TEE = { name: "Medal", courseRating: 71.3, slopeRating: 128, par: 72 } as const;

/**
 * THE ALLOWANCE FOR INDIVIDUAL NET STROKE PLAY: 95% (WHS Rules of Handicapping, Appendix C). A literal, never read from
 * the app's `recommendedAllowance`: the spec compares the app's answer with this.
 */
export const INDIVIDUAL_STROKE_PLAY_ALLOWANCE = 95;

/**
 * The club's eight members, with the plan's decimal indexes. A plus handicap is stored as a negative index (+1.2 is
 * -1.2). Invented names.
 */
export const ROSTER = [
  { name: "Ottoline Brackwater", indexTenths: -12 },
  { name: "Fennick Marlowe-Dunn", indexTenths: 0 },
  { name: "Saoirse Tullamore", indexTenths: 54 },
  { name: "Caspian Holloway-Rees", indexTenths: 105 },
  { name: "Wrenna Achterberg", indexTenths: 128 },
  { name: "Idris Pennywhistle", indexTenths: 183 },
  { name: "Marisol Quenby", indexTenths: 246 },
  { name: "Thaddeus Quillfeather", indexTenths: 540 },
] as const;

/** The member who scores hole 1 in the quality half: 10.5, where rounding twice gives 10 and the Rules give 11. */
export const TRAP_MEMBER = ROSTER[3];

/**
 * THE QA DIRECTOR'S TABLE (plan §3, Q4), worked by hand on 8 Dec with decimal indexes: playing handicap at 95%, signed
 * (a negative figure is a plus handicap: the player GIVES that many strokes back). Keyed by index in tenths.
 *
 *   Index   CH exact   x 95%     plays off   rounded twice (wrong)
 *   plus 1.2  CH -2.059, x 95% -1.956: plays off plus 2 (rounded twice: plus 2)
 *    0.0    -0.700     -0.665    +1          +1
 *    5.4     5.417      5.146     5           5
 *   10.5    11.194     10.634    11          10   <- the trap
 *   12.8    13.799     13.109    13          13
 *   18.3    20.029     19.028    19          19
 *   24.6    27.165     25.807    26          26
 *   54.0    60.468     57.445    57          57
 */
export const RULES_TABLE: Readonly<Record<number, { playing: number; roundedTwice: number }>> = {
  [-12]: { playing: -2, roundedTwice: -2 },
  0: { playing: -1, roundedTwice: -1 },
  54: { playing: 5, roundedTwice: 5 },
  105: { playing: 11, roundedTwice: 10 },
  128: { playing: 13, roundedTwice: 13 },
  183: { playing: 19, roundedTwice: 19 },
  246: { playing: 26, roundedTwice: 26 },
  540: { playing: 57, roundedTwice: 57 },
};

/** Nearest whole number of n/d, a half upwards (d > 0): floor((2n + d) / 2d). */
export const nearest = (n: number, d: number): number => Math.floor((2 * n + d) / (2 * d));

type Rated = { courseRating: number; slopeRating: number; par: number };

/** The unrounded course handicap in 1,130ths of a stroke (Rule 6.1a: Index x Slope / 113 + (CR - Par)). */
export const course1130 = (indexTenths: number, tee: Rated): number =>
  indexTenths * tee.slopeRating + (Math.round(tee.courseRating * 10) - tee.par * 10) * 113;

/** The playing handicap: `pct` of the UNROUNDED course handicap, rounded once (Rule 6.2a). Signed. */
export const playingByRule = (indexTenths: number, tee: Rated, pct: number): number => nearest(course1130(indexTenths, tee) * pct, 113_000);

/** The same figure worked the wrong way (the course handicap rounded first, then the allowance rounded again). */
export const playingRoundedTwice = (indexTenths: number, tee: Rated, pct: number): number => nearest(nearest(course1130(indexTenths, tee), 1130) * pct, 100);

/** How many strokes a playing handicap receives on a hole of stroke index `si` over 18 holes (Appendix E). Plus: negative. */
export function strokesOnHole(playing: number, si: number): number {
  if (playing >= 0) return Math.floor(playing / 18) + (si <= playing % 18 ? 1 : 0);
  // A plus handicap gives its strokes back on the EASIEST holes: stroke index 18 first.
  const back = -playing;
  const given = Math.floor(back / 18) + (si > 18 - (back % 18) ? 1 : 0);
  return given === 0 ? 0 : -given;
}

/**
 * What a screen says a player plays off, as a signed figure: "11" is 11, "scratch" is 0, and either "+2" or "-2" is a
 * plus handicap of two (the app writes plus figures with a sign; both spellings are read as a plus, never a minus).
 */
export function readPlaysOff(said: string): number | null {
  const m = /plays off\s+(scratch|[+\-−]?\d+)/i.exec(said);
  if (!m) return null;
  if (/scratch/i.test(m[1])) return 0;
  const n = Number(m[1].replace(/[+\-−]/, ""));
  return /^[+\-−]/.test(m[1]) ? -n : n;
}

/**
 * Q4: every member's playing handicap as SHOWN, against the Rules at the plan's 95%. One sentence per wrong row, naming
 * the member, the figure shown and the Rules' figure (and the rounded-twice figure, where that is what was shown).
 */
export function handicapProblems(shown: ReadonlyMap<string, number | null>, field: readonly { name: string; indexTenths: number }[], tee: Rated, pct = INDIVIDUAL_STROKE_PLAY_ALLOWANCE): string[] {
  const out: string[] = [];
  for (const p of field) {
    const want = playingByRule(p.indexTenths, tee, pct);
    const got = shown.get(p.name);
    if (got === undefined || got === null) {
      out.push(`${p.name} (index ${(p.indexTenths / 10).toFixed(1)}): no playing handicap is shown`);
      continue;
    }
    if (got !== want) {
      const twice = playingRoundedTwice(p.indexTenths, tee, pct);
      out.push(`${p.name} (index ${(p.indexTenths / 10).toFixed(1)}): plays off ${got}, the Rules give ${want} at ${pct}%${got === twice ? ` (${got} is the course handicap rounded before the allowance)` : ""}`);
    }
  }
  return out;
}

/** A round's tee sheet as stored (`Stage.teeSheet`): groups of player ids with a start hole and a time. */
export type StoredSheet = { groups?: { name?: string; startHole?: number; time?: string; playerIds?: string[] }[] };

/**
 * Q1: every drawn player has a tee time. The published sheet holds exactly the field, each player once, no empty group,
 * every group timed, the times in order. One sentence per fault; [] when the sheet is right.
 */
export function sheetProblems(sheet: StoredSheet | null, field: readonly { id: string; name: string }[]): string[] {
  if (!sheet || !Array.isArray(sheet.groups)) return ["no tee sheet is stored for Round 1"];
  const out: string[] = [];
  const seen = new Map<string, number>();
  const nameOf = new Map(field.map((p) => [p.id, p.name]));
  sheet.groups.forEach((g, i) => {
    const ids = g.playerIds ?? [];
    if (ids.length === 0) out.push(`group ${i + 1} (${g.name ?? "unnamed"}) is empty`);
    if (!/^\d{1,2}:\d{2}$/.test(g.time ?? "")) out.push(`group ${i + 1} (${g.name ?? "unnamed"}) has no tee time`);
    for (const id of ids) {
      seen.set(id, (seen.get(id) ?? 0) + 1);
      if (!nameOf.has(id)) out.push(`group ${i + 1} holds somebody who is not in the field (${id})`);
    }
  });
  for (const p of field) {
    const n = seen.get(p.id) ?? 0;
    if (n === 0) out.push(`${p.name} is in the field and has no tee time`);
    if (n > 1) out.push(`${p.name} is drawn ${n} times`);
  }
  const minutes = sheet.groups.map((g) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(g.time ?? "");
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  });
  for (let i = 1; i < minutes.length; i++) {
    if (Number.isFinite(minutes[i]) && Number.isFinite(minutes[i - 1]) && minutes[i] < minutes[i - 1]) out.push(`group ${i + 1} tees off before group ${i}`);
  }
  return out;
}

/** "08:10" as a screen may write it: "8:10", "08:10", "8.10", "8:10 AM", "20:10" or "8:10 PM". */
export function timeShownPattern(hhmm: string): RegExp {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return /$^/;
  const h = Number(m[1]);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return new RegExp(`(?<!\\d)(0?${h}|0?${h12})[:.]${m[2]}(?!\\d)`);
}

/** A page's visible words out of its HTML: comments and tags dropped, entities for the two marks a time uses read back. */
export function wordsOfHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&#183;|&middot;/g, "·")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Q5: the closing date for entries is set, is a real day, and is on or before Round 1's day. Both are CLUB days
 * (yyyy-mm-dd, compared as written); the server's day is never asked.
 */
export function deadlineProblems(regDeadline: string, roundDay: string): string[] {
  const day = (regDeadline ?? "").trim().slice(0, 10);
  if (!day) return ["no closing date for entries is set (Event.regDeadline is empty)"];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return [`the closing date for entries is not a day: "${regDeadline}"`];
  if (roundDay && day > roundDay) return [`entries close on ${day}, after Round 1 is played on ${roundDay}`];
  return [];
}

/** The presses the walk SAID it made, by kind. */
export type WalkTally = { press: number; choose: number; key: number; type: number; pick: number };
/** What the browser itself saw in the counted stretch (the init script in the spec). */
export type BrowserTally = { clicks: number; selects: number; enters: number };

/**
 * THE SECOND COUNTER MUST AGREE (plan §1). Every `press` and every `type` (the click into its box) is one real click;
 * every `choose` is one change of a select; every `key` is one Enter. A press made outside the walk is a click the walk
 * never said, and is named here.
 */
export function counterProblems(walk: WalkTally, browser: BrowserTally): string[] {
  const out: string[] = [];
  const clicks = walk.press + walk.type;
  if (browser.clicks !== clicks) out.push(`the browser saw ${browser.clicks} clicks; the walk made ${clicks} (${walk.press} presses and ${walk.type} clicks into a box)`);
  if (browser.selects !== walk.choose) out.push(`the browser saw ${browser.selects} choices from a list; the walk made ${walk.choose}`);
  if (browser.enters !== walk.key) out.push(`the browser saw ${browser.enters} Enter keys; the walk pressed ${walk.key}`);
  return out;
}

/** The first Saturday strictly after `today` (yyyy-mm-dd), worked here, not by the app. */
export function saturdayAfter(today: string): string {
  const [y, m, d] = today.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, 12));
  const ahead = ((6 - t.getUTCDay() + 7) % 7) || 7;
  t.setUTCDate(t.getUTCDate() + ahead);
  return t.toISOString().slice(0, 10);
}
