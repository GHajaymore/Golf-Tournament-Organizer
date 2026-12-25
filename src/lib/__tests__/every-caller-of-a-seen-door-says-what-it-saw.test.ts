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
 * listed here stores a press that says nothing of what was seen as every press was stored before (`domain/seen-figure.ts`), but
 * `setBracketResult`, which refuses it (24 Dec 2026, seventeenth sheet, 1), so a caller that forgets is not refused: it writes over a
 * newer figure without a word. So this reads every call of each listed door in
 * `src` (and of a screen's own function that only passes its arguments on to one), and holds two things:
 *
 *   1. it carries what was seen (`saw`; `expectedFrom` for `setPlayerIndex`, which has always said it that way);
 *   2. what was seen is never read off the row the screen drew AT THE PRESS (`saw: { email: p.email }`, `expectedFrom: p.handicap`):
 *      a figure another screen saved arrives in that row with any redraw, while the person is still in the box, and is then sent as
 *      seen and stored over (review item 3). What was seen is kept by the shared hooks (`useTypedBoxes`, `useStoredFacts`,
 *      `useSeenFigures`), or by the form itself when it was opened (a ref, `.current`).
 *
 *   3. what was seen is kept by a hook that hears EVERY answer (the Principal Engineer's design for #1895, section 6.1; the Golf
 *      Product Lead's ruling of 23 Dec 2026, finding 1: "It should not be possible for a caller to forget"). After a lost answer the
 *      press has seen two figures (R1), and only the hook that sent the press hears that the answer was lost. So the door is called
 *      inside the callback of the hook's own send (`seen.press(…, (saw) => door({ …, saw }))` of `useSeenFigures`,
 *      `boxes.leave(row, typed, (saw) => door(…, { saw: saw((v) => ({ … })) }))` of `useTypedBoxes`), and hands on the `saw` it is
 *      given. A screen may write that send once for its lines, in a function of its own that hands `act` the hook's `saw` and
 *      nothing else (`pressSeen` on Rounds & formats, whose lines hear a lost answer as a throw). A START of a game saw nothing there
 *      by definition, and sent again it is the start that stands (rule 4), so it needs no hook.
 *      A screen that still keeps what was seen in a ref of its own is named in `KEEPS_ITS_OWN_SEEN` (design section 9, F1:
 *      before launch, its own pull request), by how many calls; that table only shrinks, and its total is pinned.
 *
 * A call that may go without is named in `MAY_GO_WITHOUT` with its reason, and a reason that no longer matches a call fails.
 * RED on c4ad069bb: `RegistrationClient` reads the entry's address (item 3) and its index (the same fault, on `setPlayerIndex`) off
 * the row at the press. Test 3 and the hook's members are RED on c2c9699e6, by reading: Event setup, Players & scoring and Entry
 * terms build `saw` by hand outside any press, and `SeenFigures` still has `saw`, `settle`, `tookNow` and `lost`. Green with the build.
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
  // The set a tee control showed (Golf, 23 Dec 2026, "The tee doors and what the screen showed"): the tournament's, a flight's, a
  // player's own and a course's standard tees. RED until the build of slot 17: seven screens press them and none says what it showed.
  setEventDefaultTee: "saw",
  setFlightTee: "saw",
  setPlayerTee: "saw",
  setStandingTees: "saw",
  // Who the page showed as a contest's winner (Golf, 24 Dec 2026, third sheet, 1b). RED until the build of slot 17: two presses, neither says.
  setContestWinners: "saw",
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
  // The other two terms a side's strokes come from, judged the same way (Golf, 24 Dec 2026, third sheet, 2): the split and the count.
  setStageAllowanceWeights: "saw",
  setStageCountBest: "saw",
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
          "setTee(teeId)": NOT_LIVE,
          "setTee(standing.id)": NOT_LIVE,
          "setStandingTees(tees.course.id, teeId)": NOT_LIVE,
          "setScores(scores.draft)": NOT_LIVE,
          "setScores(scoreSettingsOf(standard))": NOT_LIVE,
          "saveTournamentSettings(blockSave({ ...settings, leaderboardVisibility: to }, \"share\"))": NOT_LIVE,
          "saveTournamentSettings(blockSave({ ...settings, ...to }, \"howIn\"))": NOT_LIVE,
        },
      }
    : {}),
};
/**
 * Calls the server makes for a press of its own, on a row that press has just made: they say what was seen like any other (rule 1), but
 * there is no screen and so no hook to keep it (rule 3). By the call's own words, `saw` and all: one that stops saying it is caught.
 */
const MADE_BY_THE_PRESS: Record<string, Record<string, string>> = {
  "src/app/actions/tournament.ts": {
    "setPlayerTee(entered[i], match.teeId, { saw: { teeId: null } })":
      "the entry file's Tee column, put on an entry the same press has just made with no set: one chosen for him since, at another desk, stands (24 Dec 2026, A3)",
  },
};
const said = (c: Call) => `${c.via}(${c.args.replace(/\s+/g, " ").trim()})`;
const SCOPE = ["src/components", "src/app"];
const calls = SCOPE.flatMap(walk).flatMap((file) => callsIn(file, readSource(file)));

/** The names a file gives the two hooks that hear every answer: `const seen = useSeenFigures()`, `const amounts = useTypedBoxes(…)`. */
const hookNames = (src: string): string[] =>
  /\bimport\b[^;]*\b(useSeenFigures|useTypedBoxes)\b[^;]*\bfrom\b/.test(src)
    ? [...src.matchAll(/const ([A-Za-z_$][\w$]*) = (?:useSeenFigures|useTypedBoxes)(?:<[^>]*>)?\(/g)].map((m) => m[1])
    : [];
/** `saw` handed on as a value (`{ saw }`, `saw: saw((v) => …)`, `...(saw ? { saw } : {})`), never only as a key built by hand. */
const handsOnSaw = (args: string): boolean => /(?<![\w$.])saw(?![\w$]|\s*:)/.test(args);
/**
 * The functions a screen sends through that are the hook's own press and nothing else: `const pressSeen = async (what, act) => …
 * seen.press(what, async (saw) => … act(saw) …)`. One that hands `act` anything but the hook's `saw` is not one.
 */
const ownSends = (src: string): string[] => {
  const hooks = hookNames(src);
  return [...src.matchAll(/const ([A-Za-z_$][\w$]*) = async [<(]/g)].flatMap((m) => {
    const ends = src.indexOf("\n  };", m.index!);
    const body = src.slice(m.index!, ends < 0 ? undefined : ends);
    const calls = [...body.matchAll(/(?<![\w$.])act\(([^()]*)\)/g)].map((c) => c[1].trim());
    return hooks.some((hook) => body.includes(`${hook}.press(what, async (saw) =>`)) && calls.length > 0 && calls.every((c) => c === "saw") ? [m[1]] : [];
  });
};
/** A press that starts a game (`{ start: … }`), with nothing said of what was seen. */
const startsAGame = (call: Call): boolean => DOORS[call.door] === "saw|start" && /\bstart\s*:/.test(call.args) && !/\bsaw\b/.test(call.args);
/**
 * The call is written inside the callback of one of those hooks' sends (`<hook>.press(` or `<hook>.leave(`), which is handed `saw`,
 * and gives the door that `saw`.
 */
function inAHooksSend(src: string, call: Call): boolean {
  const named = (name: string) => name.replace(/[\\$]/g, "\\$&");
  const sends = [...hookNames(src).map((hook) => `${named(hook)}\\??\\.(?:press|leave)`), ...ownSends(src).map(named)];
  for (const send of sends) {
    for (const m of src.matchAll(new RegExp(`(?<![\\w$.])${send}\\(`, "g"))) {
      const open = m.index! + m[0].length - 1;
      const span = bracketed(src, open);
      if (call.at <= open || call.at >= open + span.length) continue;
      if (/(?<![\w$])\(\s*saw\s*\)\s*=>/.test(src.slice(open, call.at)) && handsOnSaw(call.args)) return true;
    }
  }
  return false;
}

/**
 * The screens that still keep what was seen in a ref or a variable of their own, and so hear no lost answer: each file, each door
 * (or the screen's own function that only passes its arguments on), and how many calls. EXACT, and it only shrinks: a screen
 * moved to `useSeenFigures().press` or `useTypedBoxes().leave` comes off; a new call of a seen door may never go on.
 */
const F1 = "keeps what was seen in a ref of its own and hears no lost answer (design for #1895, section 9, F1: piece E, before launch)";
const KEEPS_ITS_OWN_SEEN: Record<string, Record<string, { calls: number; why: string }>> = {
  "src/components/TeeEditor.tsx": { saveTee: { calls: 1, why: F1 } },
  "src/components/MoneyClient.tsx": { updateExpense: { calls: 1, why: F1 } },
  "src/components/CourseLibrary.tsx": { saveClubCourse: { calls: 1, why: F1 }, applySourceCard: { calls: 1, why: `${F1}; what Check source compared` } },
  "src/components/RosterClient.tsx": { updateMember: { calls: 1, why: F1 } },
  "src/components/RegistrationClient.tsx": { commitUpdate: { calls: 1, why: F1 }, setPlayerIndex: { calls: 2, why: F1 } },
  "src/components/RoundHandicaps.tsx": { setPlayerIndex: { calls: 1, why: F1 } },
};
/** The table's total, pinned: raising a line is a second edit somebody reads. */
const KEEPS_ITS_OWN_SEEN_IN_ALL = 9;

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
    // What the hook hands the callback is not a field of the row, though the row is handed to the press beside it.
    const hooked = stripComments(
      [
        "seen.press({ sent: mine, shown: { teePolicy: settings.teePolicy } }, (saw) => saveTournamentSettings({ ...mine, saw }));",
        "amounts.leave(p.id, typed, (saw) => updatePrize(p.id, { amount: typed, saw: saw((amount) => ({ amount })) }));",
      ].join("\n"),
    );
    expect(callsIn("y.tsx", hooked)).toHaveLength(2);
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
      ["src/components/RoundTeamScoring.tsx", "setStageAllowanceWeights"],
      ["src/components/rounds/RoundsCard.tsx", "setStageAllowanceWeights"],
      ["src/components/RoundTeamScoring.tsx", "setStageCountBest"],
      ["src/components/rounds/RoundsCard.tsx", "setStageCountBest"],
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

  it("CONTROL: a call inside a hook's send, handed its `saw`, passes; one outside, on another `.press`, or with a `saw` built by hand is caught", () => {
    const HOOKS = 'import { useSeenFigures } from "./useStoredFacts";\nimport { useTypedBoxes } from "./useTypedBoxes";\n';
    const BODY = [
      "const seen = useSeenFigures();",
      "const amounts = useTypedBoxes<number>(stored, { read, write, queue });",
      "const margins = useMargins();",
      "const a = () => seen.press({ sent: { format }, shown: { format: shown } }, (saw) => saveEvent({ format, saw }));",
      'const b = () => saveEvent({ format, saw: { format: seen.saw("format", shown) } });',
      "const c = () => amounts.leave(p.id, typed, async (saw) => await updatePrize(p.id, { amount: typed, saw: saw((amount) => ({ amount })) }));",
      "const d = () => margins.press(m, (saw) => setBracketResult(m.key, typed, w, { saw }));",
      "const e = () => seen.press({ sent: { format }, shown: { format: shown } }, (saw) => saveEvent({ format, saw: { format: shown } }));",
      "const f = () => seen.press({ sent: { days }, shown: { days: shown } }, () => setTournamentDates(a, b, false, { saw }));",
    ].join("\n");
    const hooked = stripComments(HOOKS + BODY);
    const found = callsIn("x.tsx", hooked);
    expect(found.map((c) => c.door), "CONTROL: the planted calls are not all read").toEqual(["updatePrize", "setBracketResult", "saveEvent", "saveEvent", "saveEvent", "setTournamentDates"]);
    const inside = (src: string) => Object.fromEntries(callsIn("x.tsx", src).map((c) => [src.slice(src.lastIndexOf("const ", c.at) + 6, src.lastIndexOf("const ", c.at) + 7), inAHooksSend(src, c)]));
    // a: the form's press; c: the box's leave. b: by hand, outside any press; d: a `.press` that is not the hook's; e: a `saw` built
    // by hand inside the press; f: a callback handed no `saw`, the door given one from outside it.
    expect(inside(hooked)).toEqual({ a: true, b: false, c: true, d: false, e: false, f: false });
    // The same screen without the hooks imported: nothing it does is a hook's send.
    expect(Object.values(inside(stripComments(BODY))), "a file that does not import the hooks is read as if it did").toEqual([false, false, false, false, false, false]);
  });

  it("CONTROL: a press through a screen's own function counts only where that function is the hook's press; a start needs none", () => {
    const screen = (hands: string) =>
      stripComments(
        [
          'import { useSeenFigures } from "./useStoredFacts";',
          "const seen = useSeenFigures();",
          "  const pressSeen = async <R extends Sent>(what: What, act: (saw: Saw | undefined) => Promise<R>): Promise<R> => {",
          `    return (await seen.press(what, async (saw) => ${hands})) as R;`,
          "  };",
          "  const a = () => pressSeen({ sent, shown }, (saw) => facts.send(values, async () => await setCupSettings(16, undefined, { saw, by })));",
          "  const b = () => pressElse({ sent, shown }, (saw) => setCupSettings(16, undefined, { saw, by }));",
          "  const c = () => saveSideGame(stageId, kind, cents, name, undefined, { start: { playerIds } });",
          "  const d = () => saveSideGame(stageId, kind, cents, name, undefined, { saw: { buyInCents: 0, stakeNote: null } });",
        ].join("\n"),
      );
    const inside = (src: string) => callsIn("x.tsx", src).filter((c) => c.door === "setCupSettings").map((c) => inAHooksSend(src, c));
    expect(inside(screen("act(saw)")), "the screen's own send, and a function that is not one").toEqual([true, false]);
    expect(inside(screen("act({ pointsToWin: 14 })")), "a function that hands on something else is read as the hook's press").toEqual([false, false]);
    expect(callsIn("x.tsx", screen("act(saw)")).filter((c) => c.door === "saveSideGame").map(startsAGame), "a start, and a stake box").toEqual([true, false]);
  });

  it("3. what was seen is kept by a hook that hears every answer, or the screen is named with how many calls", () => {
    const own: Record<string, number> = {};
    for (const c of calls) {
      if (MAY_GO_WITHOUT[c.file]?.[said(c)] || MADE_BY_THE_PRESS[c.file]?.[said(c)] || startsAGame(c) || inAHooksSend(readSource(c.file), c)) continue;
      const key = `${c.file}: ${c.via}`;
      own[key] = (own[key] ?? 0) + 1;
    }
    const listed: Record<string, number> = Object.fromEntries(
      Object.entries(KEEPS_ITS_OWN_SEEN).flatMap(([file, doors]) => Object.entries(doors).map(([via, { calls: n }]) => [`${file}: ${via}`, n])),
    );
    const differs = (is: (now: number, named: number) => boolean) =>
      [...new Set([...Object.keys(own), ...Object.keys(listed)])].filter((k) => is(own[k] ?? 0, listed[k] ?? 0)).map((k) => `${k}: ${own[k] ?? 0}, named ${listed[k] ?? 0}`);
    expect(
      differs((now, named) => now > named),
      "a seen door called outside the callback of `useSeenFigures().press` or `useTypedBoxes().leave` cannot hear a lost answer: its next press is refused as another screen's (R1)",
    ).toEqual([]);
    expect(differs((now, named) => now < named), "fewer than named: lower the number, or take the screen off, and lower the total").toEqual([]);
    expect(Object.values(listed).reduce((sum, n) => sum + n, 0), "the total pinned under the table").toBe(KEEPS_ITS_OWN_SEEN_IN_ALL);
    for (const doors of Object.values(KEEPS_ITS_OWN_SEEN)) for (const { why } of Object.values(doors)) expect(why.length, "a screen named without its reason").toBeGreaterThan(20);
  });

  it("3. CONTROL: the screens this pass moves are read as inside a hook's send, not named", () => {
    for (const file of ["src/components/EventSetupClient.tsx", "src/components/EntryTermsCard.tsx", "src/components/PlaySettings.tsx", "src/components/PrizesClient.tsx", "src/components/BracketClient.tsx", "src/components/CasualRoundPanel.tsx", "src/components/CupTile.tsx", "src/components/LeagueSettings.tsx", "src/components/RoundAllowance.tsx", "src/components/RoundTeamScoring.tsx", "src/components/rounds/RoundsCard.tsx", "src/components/SkinsPotClient.tsx"]) {
      expect(KEEPS_ITS_OWN_SEEN[file], `${file} is named as keeping its own seen figures`).toBeUndefined();
      const mine = calls.filter((c) => c.file === file && !MAY_GO_WITHOUT[c.file]?.[said(c)]);
      expect(mine.length, `CONTROL: no seen door is read in ${file}`).toBeGreaterThan(0);
      expect(mine.filter((c) => !inAHooksSend(readSource(file), c)).map(said), `${file}: a seen door called outside the hook's send`).toEqual([]);
    }
  });

  it("the hook gives no way to a `saw` by hand: `SeenFigures` has `press`, and no `saw`, `settle`, `tookNow` or `lost`", () => {
    const src = readSource("src/components/useStoredFacts.ts");
    const at = src.indexOf("export interface SeenFigures");
    expect(at, "CONTROL: the hook's interface is not where it was").toBeGreaterThan(-1);
    const members = bracketed(src, src.indexOf("{", at));
    expect(members, "the hook has no press: a caller builds what was seen itself").toMatch(/\bpress\s*:/);
    expect(members, "CONTROL: the members are not read").toMatch(/\btyped\s*:/);
    const byHand = [...members.matchAll(/^\s*(saw|settle|tookNow|lost)\s*[?]?\s*:/gm)].map((m) => m[1]);
    expect(byHand, "a member that lets a caller build or move what was seen by hand, and forget a lost answer").toEqual([]);
  });

  it("a call named as made by the press itself is the server's, and says what was seen", () => {
    const named = calls.filter((c) => MADE_BY_THE_PRESS[c.file]?.[said(c)]);
    expect(named.length, "CONTROL: no named call is read").toBeGreaterThan(0);
    for (const c of named) {
      expect(readSource(c.file), `${c.file} is not a file of the server's own actions`).toMatch(/^\s*"use server";/);
      expect(saysSeen(readSource(c.file), c), `${c.file}: ${said(c)} says nothing of what was seen`).toBe(true);
    }
  });

  it("the named calls hold only what is still there", () => {
    const listed = [...Object.entries(MAY_GO_WITHOUT), ...Object.entries(MADE_BY_THE_PRESS)].flatMap(([file, whats]) => Object.keys(whats).map((what) => `${file}: ${what}`));
    expect(listed.filter((l) => !calls.some((c) => l === `${c.file}: ${said(c)}`))).toEqual([]);
    const named = Object.entries(KEEPS_ITS_OWN_SEEN).flatMap(([file, doors]) => Object.keys(doors).map((via) => `${file}: ${via}`));
    expect(named.filter((n) => !calls.some((c) => n === `${c.file}: ${c.via}`)), "a screen named as keeping its own seen figures no longer calls that door").toEqual([]);
  });
});
