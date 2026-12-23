import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource, stripComments } from "./source";

/**
 * EVERY CALLER OF A DOOR THAT JUDGES WHAT WAS SEEN SAYS WHAT ITS PERSON SAW, AND NEVER READS IT OFF THE ROW AT THE PRESS
 * (D19-UNTOUCHED-BOX; the Principal Engineer's design, section 8; his review of the fix, 23 Dec 2026, item 3 and "Not built": "The
 * source guard of design section 8 is not on this head; without it item 3 was not caught"; the Golf Product Lead's ruling of 22 Dec
 * 2026, Q2: "'Saw' means the figure the box showed when they began typing").
 *
 * The rule is the door's (piece D ruling, 8): a cured door with one screen still pressing it blind is a known serious fault. A door
 * listed here stores a press that says nothing of what was seen as every press was stored before (`domain/seen-figure.ts`), so a
 * caller that forgets is not refused: it writes over a newer figure without a word. So this reads every call of each listed door in
 * `src` (and of a screen's own function that only passes its arguments on to one), and holds two things:
 *
 *   1. it carries what was seen (`saw`; `expectedFrom` for `setPlayerIndex`, which has always said it that way);
 *   2. what was seen is never read off the row the screen drew AT THE PRESS (`saw: { email: p.email }`, `expectedFrom: p.handicap`):
 *      a figure another screen saved arrives in that row with any redraw, while the person is still in the box, and is then sent as
 *      seen and stored over (review item 3). What was seen is kept by the shared hooks (`useTypedBoxes`, `useStoredFacts`,
 *      `useSeenFigures`), or by the form itself when it was opened (a ref, `.current`).
 *
 * A call that may go without is named in `MAY_GO_WITHOUT` with its reason, and a reason that no longer matches a call fails.
 * RED on c4ad069bb: `RegistrationClient` reads the entry's address (item 3) and its index (the same fault, on `setPlayerIndex`) off
 * the row at the press.
 */

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "__tests__" || name === "node_modules" ? [] : walk(p);
    return /\.(ts|tsx)$/.test(p) && !p.endsWith(".d.ts") ? [p.replace(/\\/g, "/")] : [];
  });

/**
 * Each door, and the word its press says what was seen with. The two money doors of piece D take one of two presses (`GamePress`): a
 * stake box or the skins card says what it saw (`saw`); the start form says it starts (`start`), which saw nothing there by
 * definition and is refused over a game standing under that name, so it counts as saying it (the design, section 5).
 */
const DOORS: Record<string, "saw" | "expectedFrom" | "saw|start"> = {
  updatePrize: "saw",
  setBracketResult: "saw",
  updateSignup: "saw",
  saveEvent: "saw",
  setTournamentDates: "saw",
  saveEntryTerms: "saw",
  saveTournamentSettings: "saw",
  updateMember: "saw",
  updateExpense: "saw",
  saveClubCourse: "saw",
  saveTee: "saw",
  // Take the directory's card: what Check source compared (Golf, "Two more, 23 Dec", 1; the PE's design of 23 Dec).
  applySourceCard: "saw",
  setPlayerIndex: "expectedFrom",
  saveSideGame: "saw|start",
  saveSkinsPot: "saw|start",
  // How the cup is decided (points to win and the holder, two facts), the league's points table, a round's allowance: piece D,
  // ruling 8 ("no caller of these five doors presses without saying what it saw"), on CupTile, LeagueSettings, RoundAllowance,
  // RoundTeamScoring and Rounds & formats.
  setCupSettings: "saw",
  setLeagueSettings: "saw",
  setStageAllowance: "saw",
};

/** From the opening bracket at `from` to the one that closes it. */
const bracketed = (src: string, from: number): string => {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    if ("{([".includes(src[i])) depth++;
    else if ("})]".includes(src[i]) && --depth === 0) return src.slice(from, i + 1);
  }
  return src.slice(from);
};
/** From `from` to the `,` or the bracket that ends the value. */
const valueAt = (src: string, from: number): string => {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    if ("{([".includes(src[i])) depth++;
    else if ("})]".includes(src[i])) {
      if (depth === 0) return src.slice(from, i);
      depth--;
    } else if (depth === 0 && ",;".includes(src[i])) return src.slice(from, i);
  }
  return src.slice(from);
};

type Call = { file: string; door: string; via: string; args: string; at: number };

/** Every call of `name` in `src`: its argument text (without the brackets) and where it starts. Definitions are not calls. */
const callsOf = (src: string, name: string): { args: string; at: number }[] =>
  [...src.matchAll(new RegExp(`(?<![\\w.$])${name}\\(`, "g"))]
    .filter((m) => !/(function\s+|function\*\s*)$/.test(src.slice(Math.max(0, m.index! - 12), m.index!)))
    .map((m) => ({ args: bracketed(src, m.index! + name.length).slice(1, -1), at: m.index! }));

/**
 * The screen's own function a call sits in, when that function only hands its own arguments on to the door
 * (`const commitUpdate = (playerId, patch) => … updateSignup(playerId, patch)`): its name, else null.
 */
const passedThrough = (src: string, at: number, args: string): string | null => {
  const names = args.split(",").map((a) => a.trim()).filter(Boolean);
  if (names.length === 0 || !names.every((a) => /^[A-Za-z_$][\w$]*$/.test(a))) return null;
  const decls = [...src.slice(0, at).matchAll(/const ([A-Za-z_$][\w$]*) = (?:async )?\(/g)];
  for (const d of decls.reverse()) {
    const open = d.index! + d[0].length - 1;
    const params = bracketed(src, open);
    const body = src.slice(open + params.length, open + params.length + 4000);
    const own = params.slice(1, -1).split(",").map((p) => p.trim().split(/[:=?\s]/)[0]).filter(Boolean);
    if (open + params.length < at && at - open < 4000 && names.every((n) => own.includes(n)) && body.length > 0) return d[1];
  }
  return null;
};

/** Every call of every door, through any function that only passes its arguments on. */
function callsIn(file: string, src: string): Call[] {
  const found: Call[] = [];
  for (const door of Object.keys(DOORS)) {
    for (const { args, at } of callsOf(src, door)) {
      const via = passedThrough(src, at, args);
      const outer = via ? callsOf(src, via) : [];
      // A function handed on by name (`onDays={setDays}`) is pressed out of sight: the door's own call is judged.
      if (!via || outer.length === 0) {
        found.push({ file, door, via: door, args, at });
        continue;
      }
      for (const o of outer) found.push({ file, door, via: via!, args: o.args, at: o.at });
    }
  }
  return found;
}

/**
 * The text a press is built from: the call itself, and for each name it passes (`saw`, `press`), the `const <name> = …` written
 * before it in the file (`const press = { …, saw: { ...seenOf.current } }; updateMember(editing, press)`). One step further, a press
 * a screen's own helper builds (`const press = sawNow(); setStageAllowance(id, to, force, press)`, with `const sawNow = () => ({ saw:
 * … })` above): the helper's body is what the press is made of, so it is read for both holds, the row as much as the word.
 */
function seenText(src: string, call: Call): string {
  const before = src.slice(0, call.at);
  const definedBefore = (name: string): string[] => {
    const at = before.lastIndexOf(`const ${name} = `);
    if (at < 0) return [];
    const from = at + `const ${name} = `.length;
    const value = valueAt(src, from);
    // The function the call is written in is not what it passes.
    return from + value.length > call.at ? [] : [value];
  };
  const names = new Set([...call.args.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)(?![\w$])/g)].map((m) => m[1]));
  const defined = [...names].flatMap(definedBefore);
  const helpers = new Set(defined.flatMap((value) => [...value.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1])));
  return [call.args, ...defined, ...[...helpers].flatMap(definedBefore)].join("\n");
}
/** Says what was seen at all. */
const saysSeen = (src: string, call: Call): boolean => new RegExp(`\\b(?:${DOORS[call.door]})\\b`).test(seenText(src, call));

/** The rows a screen draws, by the names its rows are given: a field read off one AT THE PRESS is the row as last drawn. */
const ROW = /^(p|m|e|r|t|c|row|entry|player|member|line|prize|tee|course|tie|match|expense)$/;
/** Each figure given as seen that is a field read off a drawn row, not kept by a hook or by the form when it was opened. */
function readOffTheRow(src: string, call: Call): string[] {
  const word = DOORS[call.door];
  const text = seenText(src, call);
  const values = [...text.matchAll(new RegExp(`\\b(?:${word})\\s*:\\s*`, "g"))].map((m) => {
    const from = m.index! + m[0].length;
    return text[from] === "{" ? bracketed(text, from) : valueAt(text, from);
  });
  // `saw` handed on by name: what it was made from is what was seen.
  const own = src.slice(0, call.at).lastIndexOf(`const ${word} = `);
  if (own >= 0 && new RegExp(`(?<![\\w$.])${word}(?![\\w$]|\\s*:)`).test(call.args)) values.push(valueAt(src, own + `const ${word} = `.length));
  const reads = values.flatMap((v) => {
    // What a call works out is the hook's or a helper's answer (`seen.saw("x", shown)`, `indexSeen(saw)`), not a field of the row.
    let plain = v;
    for (let i = 0; i < 6; i++) plain = plain.replace(/[\w$.]+\s*\([^()]*\)/g, "( )");
    return [...plain.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\b(?!\s*\()/g)]
      .filter(([, who, field]) => field !== "current" && ROW.test(who))
      .map(([read]) => read);
  });
  return [...new Set(reads)];
}

/** A call that may go without saying what was seen, and why. Each is judged by what its call says; none is added to dodge rule 2. */
const EVENT_ROOM_BUILDING = /\bevent:\s*"building"/.test(readSource("src/lib/domain/console-merges.ts"));
const NOT_LIVE =
  "the Event room of the new look, never shown in production while `event` is \"building\" (console-merges.ts); the review puts its cure on the gate of the PR that turns it on";
const MAY_GO_WITHOUT: Record<string, Record<string, string>> = {
  "src/components/home/ShareCard.tsx": {
    "saveTournamentSettings(blockSave(form, \"share\"))": "the share block: who may see the board, rule 3 until ruled (review, 'Not built'); it never carries the tee policy",
  },
  "src/components/players/EntriesHowInCard.tsx": {
    "saveTournamentSettings(blockSave(form, \"howIn\"))": "how players get in, rule 3 until ruled (review, 'Not built'); it never carries the tee policy",
  },
  "src/components/RegistrationClient.tsx": {
    "commitUpdate(p.id, { handicapType: kind })": "a kind for an entry with no index: there is no figure to have seen (review, 'Checked and right')",
  },
  ...(EVENT_ROOM_BUILDING
    ? {
        "src/components/event/EventDetails.tsx": {
          "saveEvent({ name: called, format, courseMode, ...place, playerCountMode: e.playerCountMode, ...playKind })": NOT_LIVE,
          "setDays(date.draft.start, date.draft.end || date.draft.start, e.datesTentative)": NOT_LIVE,
          "setDays(more.draft.days.start, more.draft.many ? more.draft.days.end : more.draft.days.start, more.draft.tentative)": NOT_LIVE,
          "saveTournamentSettings(blockSave({ ...settings, teePolicy }, \"tees\"))": NOT_LIVE,
          "setScores(scores.draft)": NOT_LIVE,
          "setScores(scoreSettingsOf(standard))": NOT_LIVE,
          "saveTournamentSettings(blockSave({ ...settings, leaderboardVisibility: to }, \"share\"))": NOT_LIVE,
          "saveTournamentSettings(blockSave({ ...settings, ...to }, \"howIn\"))": NOT_LIVE,
        },
      }
    : {}),
};
const said = (c: Call) => `${c.via}(${c.args.replace(/\s+/g, " ").trim()})`;
const SCOPE = ["src/components", "src/app"];
const calls = SCOPE.flatMap(walk).flatMap((file) => callsIn(file, readSource(file)));

describe("every caller of a door that judges what was seen says what its person saw", () => {
  it("CONTROL: it finds a call, a call that forgets, a press passed through a screen's own function, and a figure read off the row", () => {
    const screen = stripComments(
      [
        "const keep = () => updatePrize(p.id, { amount: typed, saw: { amount: saw } });",
        "const forgot = () => updatePrize(p.id, { amount: typed });",
        "const commitUpdate = (playerId: string, patch: Patch) => startTransition(async () => { await updateSignup(playerId, patch); });",
        "<input onBlur={(e) => commitUpdate(p.id, { email: v, saw: { email: p.email ?? \"\" } })} />",
        "const opened = () => updateExpense(id, { ...input, saw: drawn.current });",
        "const index = (p: Row) => setPlayerIndex(p.id, { index: v, expectedFrom: p.handicap });",
        "export async function updatePrize(id: string) {}",
      ].join("\n"),
    );
    const found = callsIn("x.tsx", screen);
    expect(found.map(said)).toEqual([
      "updatePrize(p.id, { amount: typed, saw: { amount: saw } })",
      "updatePrize(p.id, { amount: typed })",
      'commitUpdate(p.id, { email: v, saw: { email: p.email ?? "" } })',
      "updateExpense(id, { ...input, saw: drawn.current })",
      "setPlayerIndex(p.id, { index: v, expectedFrom: p.handicap })",
    ]);
    expect(found.map((c) => saysSeen(screen, c))).toEqual([true, false, true, true, true]);
    expect(found.map((c) => readOffTheRow(screen, c))).toEqual([[], [], ["p.email"], [], ["p.handicap"]]);
    // A figure the hook works out is not a field of the row, though the row is handed to it.
    const hooked = stripComments('const saw = { teePolicy: seen.saw("teePolicy", settings.teePolicy) };\nsaveTournamentSettings({ ...mine, saw });');
    expect(callsIn("y.tsx", hooked).flatMap((c) => readOffTheRow(hooked, c))).toEqual([]);
    // And one made from the row before the press, handed on by name, is read for what it was made of.
    const named = stripComments("const saw = { email: p.email };\nupdateSignup(p.id, { email: v, saw });");
    expect(callsIn("z.tsx", named).flatMap((c) => readOffTheRow(named, c))).toEqual(["p.email"]);
  });

  it("CONTROL: a press built by the screen's own helper is read through the helper, for the word and for the row", () => {
    const screen = stripComments(
      [
        'const sawNow = () => ({ saw: { allowance: seen.saw("allowance", storedFigure) } });',
        "const drawnShare = (r: Row) => ({ saw: { allowance: r.allowance } });",
        "const nothingSeen = () => ({ force: true });",
        "const keep = () => { const press = sawNow(); setStageAllowance(stageId, 90, false, press); };",
        "const offRow = () => { const press = drawnShare(r); setStageAllowance(stageId, 90, false, press); };",
        "const blind = () => { const press = nothingSeen(); setStageAllowance(stageId, 90, false, press); };",
      ].join("\n"),
    );
    const found = callsIn("w.tsx", screen);
    expect(found.map(said)).toEqual(Array.from({ length: 3 }, () => "setStageAllowance(stageId, 90, false, press)"));
    expect(found.map((c) => saysSeen(screen, c))).toEqual([true, true, false]);
    expect(found.map((c) => readOffTheRow(screen, c))).toEqual([[], ["r.allowance"], []]);
  });

  it("CONTROL: it reads the real callers", () => {
    expect(calls.length, "the calls of the listed doors").toBeGreaterThanOrEqual(15);
    for (const [file, door] of [
      ["src/components/PrizesClient.tsx", "updatePrize"],
      ["src/components/BracketClient.tsx", "setBracketResult"],
      ["src/components/CasualRoundPanel.tsx", "updateSignup"],
      ["src/components/EventSetupClient.tsx", "saveEvent"],
      ["src/components/EntryTermsCard.tsx", "saveEntryTerms"],
      ["src/components/PlaySettings.tsx", "saveTournamentSettings"],
      ["src/components/RosterClient.tsx", "updateMember"],
      ["src/components/MoneyClient.tsx", "updateExpense"],
      ["src/components/CourseLibrary.tsx", "saveClubCourse"],
      ["src/components/TeeEditor.tsx", "saveTee"],
      ["src/components/CourseLibrary.tsx", "applySourceCard"],
      ["src/components/RegistrationClient.tsx", "updateSignup"],
      ["src/components/RoundHandicaps.tsx", "setPlayerIndex"],
      ["src/components/ContestsClient.tsx", "saveSideGame"],
      ["src/components/SkinsPotClient.tsx", "saveSkinsPot"],
      ["src/components/SideBetStart.tsx", "saveSideGame"],
      ["src/components/SideBetStart.tsx", "saveSkinsPot"],
      ["src/components/CupTile.tsx", "setCupSettings"],
      ["src/components/rounds/RoundsCard.tsx", "setCupSettings"],
      ["src/components/LeagueSettings.tsx", "setLeagueSettings"],
      ["src/components/RoundAllowance.tsx", "setStageAllowance"],
      ["src/components/RoundTeamScoring.tsx", "setStageAllowance"],
      ["src/components/rounds/RoundsCard.tsx", "setStageAllowance"],
    ])
      expect(calls.some((c) => c.file === file && c.door === door), `${file} calls ${door}`).toBe(true);
  });

  it("1. every call says what was seen, or is named with its reason", () => {
    const blind = calls.filter((c) => !saysSeen(readSource(c.file), c) && !MAY_GO_WITHOUT[c.file]?.[said(c)]).map((c) => `${c.file}: ${said(c)}`);
    expect(blind, "a press that says nothing of what was seen is stored over whatever the club holds: send what the hook kept").toEqual([]);
  });

  it("2. what was seen is never read off the row the screen drew, at the press", () => {
    const off = calls.flatMap((c) => readOffTheRow(readSource(c.file), c).map((read) => `${c.file}: ${said(c)} gives ${read} as seen`));
    expect(
      off,
      "the row as last drawn is not what the box showed when the typing began: a figure another screen saved arrives in it with any redraw, and is then sent as seen",
    ).toEqual([]);
  });

  it("the named calls hold only what is still there", () => {
    const listed = Object.entries(MAY_GO_WITHOUT).flatMap(([file, whats]) => Object.keys(whats).map((what) => `${file}: ${what}`));
    expect(listed.filter((l) => !calls.some((c) => l === `${c.file}: ${said(c)}`))).toEqual([]);
  });
});
