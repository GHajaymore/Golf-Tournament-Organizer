import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * SCORE ENTRY WRITES A MATCH IN ONE PLACE (19 Dec 2026).
 *
 * The scores that wait there were lost five times, each time by one more place that changed them by itself: a Clear answered
 * over strokes typed since, a refused stroke that let a waiting result go over a match entered on a phone. `nextMatch`
 * (`domain/match-save.ts`) is the rule for all of it and `match-save.test.ts` runs it every way round, which is worth nothing
 * for a place that goes past it. So `happened` is the only place in the screen that calls the rule and keeps what it answers,
 * nothing else there can hold a score, and each save of a match is sent from one place.
 *
 * AND ONLY A PRESS SENDS ONE. The club puts a match somebody entered back by itself (`domain/entry-under.ts`), so an answer to
 * a score sends nothing: the screen did, twice, and replaced a match nobody here had seen.
 *
 * Going red on a change that is right? Give the change its own event in `nextMatch`. A list here grows only for something
 * that holds no score.
 */
const SCREEN = "src/components/ScoreEntryClient.tsx";

/**
 * What the screen keeps from one drawing to the next without React. Only `latest` is the matches. `speech` is the match and the side
 * the microphone was pressed for (26 Dec 2026): it says where the words may go, and holds no score.
 * `venueSaid` is the line a change of course or nine was answered with (31 Dec 2026): it keeps the line's place, and holds no score.
 */
const REFS = ["entryRef", "failures", "lastOpened", "latest", "outstanding", "recognitionRef", "sideChain", "speech", "venueSaid"];
/** Every way a match is written at the club from here. Each is sent from one place, and its answer goes to `happened`. */
const SAVES = ["saveMatchHoles", "applyMatchResult", "saveMatchScorecard", "clearMatch", "setMatchCourse"];
/** The parts of the rule: asked here, one of them would be half an answer. */
const PARTS = ["shownOf", "mineShown", "isOver", "underTheirs", "staysShown", "startingCards", "refusedOverOurOwn"];
/** What sent a match again after a score, until 19 Dec 2026. */
const RETIRED = ["covered", "strokeOver", "standsOver", "goesAfterTheCards", "asTheSidesHaveIt", "matchToo"];
/** Who may send a match: the presses, and "Save them now", which asks again once its score cards are answered. */
const SENDS: Record<string, string[]> = { persist: ["sendAgain", "setHole", "doApplyResult"], sendAgain: ["saveWaiting"] };

const times = (code: string, what: RegExp) => [...code.matchAll(what)].length;
const named = (code: string, what: RegExp) => [...code.matchAll(what)].map((m) => m[1]);
const calls = (code: string, name: string) => times(code, new RegExp(`\\b${name}\\(`, "g"));

/** The function of the screen each call of `name` is in. */
const callersOf = (code: string, name: string) =>
  [...code.matchAll(new RegExp(`\\b${name}\\(`, "g"))].map((m) => [...code.slice(0, m.index).matchAll(/^ {2}const (\w+) = /gm)].at(-1)?.[1] ?? "");

/** What in `code` writes a match, or could keep one, without the rule. */
function pastTheRule(code: string): string[] {
  const wrong: string[] = [];
  const once = (what: string, n: number) => void (n !== 1 && wrong.push(`${what}: ${n} places, not 1`));
  once("the rule is asked (nextMatch)", calls(code, "nextMatch"));
  once("the matches are written (latest.current)", times(code, /\blatest\.current[\w.[\]]*\s*=(?!=)/g));
  once("the matches are drawn (setDrawn)", calls(code, "setDrawn"));
  for (const save of SAVES) once(`a match is sent (${save})`, calls(code, save));
  for (const part of PARTS) if (new RegExp(`\\b${part}\\b`).test(code)) wrong.push(`a part of the rule is used (${part})`);
  for (const name of RETIRED) if (new RegExp(`\\b${name}\\b`).test(code)) wrong.push(`what sent a match by itself is back (${name})`);
  for (const [name, by] of Object.entries(SENDS)) for (const caller of callersOf(code, name)) if (!by.includes(caller)) wrong.push(`${caller} sends a match (${name})`);
  if (times(code, /\bnowOf\([^)]*\)[\w.[\]]*\s*=(?!=)/g) > 0) wrong.push("a match is changed where it stands (nowOf)");
  for (const ref of named(code, /const (\w+) = useRef\b/g)) if (!REFS.includes(ref)) wrong.push(`a new ref (${ref})`);
  const scores = code.split("\n").flatMap((line) => {
    const state = /const \[(\w+), \w+\] = useState(.*)/.exec(line);
    return state && /HoleResult|MatchNow|MatchCard|OnScreen|TypedResult|KeptCell|number \| null/.test(state[2]) ? [state[1]] : [];
  });
  for (const state of scores) if (state !== "drawn") wrong.push(`a score is kept outside the matches (${state})`);
  return wrong;
}

describe("score entry writes a match in one place", () => {
  const code = readSource(SCREEN);

  it("every change of one goes through the rule, and every save of one is sent from one place", () => {
    expect(pastTheRule(code)).toEqual([]);
  });

  it("the one place keeps the rule's answer whole", () => {
    const at = code.indexOf("const happened = ");
    expect(at, "CONTROL: the place").toBeGreaterThan(0);
    const body = code.slice(at, code.indexOf("return step;", at));
    expect(body).toContain("nextMatch(nowOf(m), event, worksOf(m))");
    expect(body).toContain("latest.current = { ...latest.current, [m.id]: step.next };");
    expect(body).toContain("setDrawn(latest.current);");
  });

  it("only a press sends one", () => {
    expect(Object.fromEntries(Object.keys(SENDS).map((name) => [name, [...new Set(callersOf(code, name))].sort()]))).toEqual({
      persist: ["doApplyResult", "sendAgain", "setHole"],
      sendAgain: ["saveWaiting"],
    });
  });

  it.each([
    ["sendSide", "const sendSide = async (m: EntryMatch, slot: Slot, concession: string) => {"],
    ["saveSide", "const saveSide = (m: EntryMatch, slot: Slot, concession: string) => {"],
    ["applyStrokes", "const applyStrokes = (slot: Slot, next: (number | null)[], at: number[]): boolean => {"],
  ])("CONTROL: a match sent after a score (%s) is caught", (by, opens) => {
    expect(code.split(opens), "CONTROL: the place").toHaveLength(2);
    expect(pastTheRule(code.replace(opens, `${opens}\n    sendAgain(m);`))).toEqual([`${by} sends a match (sendAgain)`]);
  });

  it("CONTROL: it sees the refs, the state and the saves there are", () => {
    expect(named(code, /const (\w+) = useRef\b/g).sort()).toEqual(REFS);
    expect(code).toMatch(/const \[drawn, setDrawn\] = useState<Record<string, MatchNow>>/);
    expect(code, "the microphone's ref is given room for a score").toContain("const speech = useRef<{ matchId: string; slot: Slot } | null>(null);");
  });

  it.each([
    ["written beside the rule", "latest.current = { ...latest.current, [m.id]: opened(m) };"],
    ["written in its place", "latest.current[m.id] = opened(m);"],
    ["drawn beside the rule", "setDrawn((prev) => ({ ...prev, [m.id]: opened(m) }));"],
    ["changed where it stands", "nowOf(m).sides.A.now[0] = 5;"],
    ["kept in a ref of its own", "const waiting = useRef<Record<string, MatchCard>>({});"],
    ["kept in a state of its own", "const [typed, setTyped] = useState<HoleResult[]>([]);"],
    ["strokes in a state of their own", "const [aStrokes, setAStrokes] = useState<(number | null)[]>([]);"],
    ["decided by a part of the rule", "const shown = shownOf(nowOf(m), worksOf(m));"],
    ["sent by the old rule", "const after = goesAfterTheCards(nowOf(m));"],
    ["asked of the rule and kept nowhere", "const step = nextMatch(nowOf(m), event, worksOf(m));"],
    ["cleared without it", "void clearMatch(m.id);"],
    ["sent without it", "void saveMatchHoles(m.id, card, []);"],
  ])("CONTROL: a match %s is caught", (_how, planted) => {
    expect(pastTheRule(`${code}\n${planted}\n`)).toHaveLength(1);
  });
});
