import { describe, expect, it } from "vitest";
import { readSource } from "../../__tests__/source";
import { eventNext, type EventNext } from "../event-next";
import { rowAskedFor as eventRowAskedFor } from "../event-rows";
import { LAUNCH_WORDS } from "../launch-words";
import { teesRefusal, type TeesOwed } from "../phase-gate";
import { NO_ROUND_YET, NO_TIMES_YET, PUBLISH_LINE_WORDS, PUBLISH_NOW, publishLines, publishNowSays, type PublishLineFacts } from "../publish-lines";
import { heldSays } from "../publish-to-players";
import { rowForDoor } from "../rounds-rows";
import { SHEET_WORDS } from "../sheet-state";
import type { TeeSheetGroup } from "../tee-sheet";
import { teesWayOut, type TournamentFacts } from "../tournament-status";
import { CELL_FAMILIES, TODAY, cellOf, day, type Cell, type CellFamily } from "./event-next-fixtures";

/**
 * THE SIX LINES OF THE NEW PUBLISH BOX, AND RULING 19'S SENTENCE (K7; the Home design of 27 Dec 2026, section 3.4).
 *
 * The guarantee: every answer in the box is one a screen already gives, said as that screen says it; each Change opens the room
 * that line is changed in, at that line; whether Publish may be pressed is the machine's answer and never judged again; the line
 * at fault is lit only where that is certain; and the sentence that offers publishing now is said only where it would not be
 * refused. The machine's answers here are REAL ones: an invented event per case, through `tournamentStatus` and `eventNext`.
 *
 * Every name is invented.
 */

const nextOf = (c: Cell): EventNext => eventNext({ status: c.status, facts: c.next, today: TODAY, day })!;
/** The machine's answer to Publish, as the shell hands it to the box (`layout.tsx`, `publishDialog.action`). */
const launchOf = (c: Cell): PublishLineFacts["launch"] => {
  const a = c.status.nextAction;
  if (!a || a.kind !== "launch") throw new Error(`the machine does not offer Publish: ${c.family} ${c.phase}`);
  return { enabled: a.enabled, refusal: a.disabledBecause, wayOut: a.wayOut };
};

const group = (n: number, time: string, startHole = 1): TeeSheetGroup => ({ name: `Group ${n}`, startHole, time, playerIds: [`zz-p${n}`] });
const SHEET = [group(1, "8:00 AM"), group(2, "8:10 AM"), group(3, "8:20 AM")];

/** What a screen hands the rule for a cell: the answers as Entries, Tee times, Rounds & formats and Event details say them. */
const factsOf = (c: Cell, over: Partial<PublishLineFacts> = {}): PublishLineFacts => ({
  stops: nextOf(c).stops,
  confirmed: c.next.confirmed,
  times: { round: "Round 1", groups: SHEET, held: null },
  round: { id: "r1", says: "Stroke play, 18 holes" },
  tees: "White",
  allowance: "95% of course handicap",
  ties: "Countback",
  teesOwed: c.tf.teesOwed ?? null,
  launch: launchOf(c),
  ...over,
});

const draft = (family: CellFamily = "stroke", shape: (f: TournamentFacts) => TournamentFacts = (f) => f): Cell => cellOf(family, "ready", shape)!;
const room = (c: Cell, key: string): string => {
  const s = nextOf(c).stops.find((x) => x.key === key);
  if (!s) throw new Error(`no stop ${key}`);
  return s.href;
};
const lit = (c: Cell, over: Partial<PublishLineFacts> = {}) => publishLines(factsOf(c, over)).lines.filter((l) => l.lit).map((l) => l.key);

describe("the six lines, each an answer another screen already gives", () => {
  const c = draft();
  const { lines, stopped } = publishLines(factsOf(c));

  it("a net stroke-play medal has all six, in the design's order, word for word as they were handed in", () => {
    expect(lines.map((l) => [l.label, l.value])).toEqual([
      ["Players", "12 confirmed"],
      ["Times", "Round 1, from 8:00 AM, every 10 minutes"],
      ["Round", "Stroke play, 18 holes"],
      ["Tees", "White"],
      ["Allowance", "95% of course handicap"],
      ["Ties", "Countback"],
    ]);
    expect(lines.map((l) => l.key)).toEqual(Object.keys(PUBLISH_LINE_WORDS));
  });

  it("publishing is not refused: nothing is stopped and no line is lit", () => {
    expect(launchOf(c).enabled, "CONTROL: the machine lets this event be published").toBe(true);
    expect(stopped).toBeNull();
    expect(lines.filter((l) => l.lit)).toEqual([]);
  });

  it("the players' figure is Entries' confirmed count, in every family", () => {
    for (const family of CELL_FAMILIES) {
      const cell = draft(family);
      expect(cell.next.confirmed, `CONTROL: ${family} has a field`).toBeGreaterThan(0);
      expect(publishLines(factsOf(cell)).lines[0], family).toMatchObject({ key: "players", value: `${cell.next.confirmed} confirmed` });
    }
    expect(publishLines(factsOf(c, { confirmed: 1 })).lines[0].value).toBe("1 confirmed");
  });

  it("an answer its own screen does not have is a line left out, never a guess: a gross round has no Allowance", () => {
    const gross = publishLines(factsOf(c, { allowance: null })).lines.map((l) => l.key);
    expect(gross).toEqual(["players", "times", "round", "tees", "ties"]);
    expect(publishLines(factsOf(c, { ties: null, tees: null })).lines.map((l) => l.key)).toEqual(["players", "times", "round", "allowance"]);
  });

  it("holds no golf of its own: the file names no format, allowance or tie-break, and asks only the rules it reads", () => {
    const src = readSource("src/lib/domain/publish-lines.ts");
    expect(src).not.toMatch(/% of|course handicap|Countback|countback|Stroke|Stableford|holes|Match play/);
    const values = [...src.matchAll(/^import (?!type )\{([^}]*)\} from "([^"]+)";/gm)].map((m) => `${m[2]}: ${m[1].replace(/type \w+,?/g, "").replace(/[\s,]+/g, " ").trim()}`);
    expect(values.sort()).toEqual(["./launch-words: LAUNCH_WORDS", "./phase-gate: teesRefusal", "./sheet-state: SHEET_WORDS groupsGoingOff", "./tee-sheet: drawTimesFrom minutesOfTeeTime", "./tournament-status: teesWayOut"]);
  });

  it("an empty row says its own screen's empty words: Tee times & draw's and the dashboard's, never words of the box's own", () => {
    expect(NO_TIMES_YET).toBe("No tee times yet");
    expect(NO_ROUND_YET).toBe("No rounds yet");
    // Tee times & draw types no words of its own: `sheet-state.test.ts` holds it to the rule these are read from.
    expect(NO_TIMES_YET, "Tee times & draw says it").toBe(SHEET_WORDS.noTimes);
    expect(readSource("src/app/(app)/dashboard/page.tsx"), "the dashboard says it").toContain(`"${NO_ROUND_YET}"`);
  });
});

describe("Times is the saved sheet's own first time and interval", () => {
  const c = draft();
  const times = (groups: TeeSheetGroup[] | null) => publishLines(factsOf(c, { times: groups === null ? null : { round: "Round 1", groups, held: null } })).lines.find((l) => l.key === "times");

  it("a sheet off at 12:45 every nine minutes says so: never the 8:00 and ten a new draw starts from", () => {
    expect(times([group(1, "12:45 PM"), group(2, "12:54 PM"), group(3, "1:03 PM")])?.value).toBe("Round 1, from 12:45 PM, every 9 minutes");
  });

  it("a shotgun, or one group, has no interval to say", () => {
    expect(times([group(1, "9:00 AM", 1), group(2, "9:00 AM", 2), group(3, "9:00 AM", 3)])?.value).toBe("Round 1, from 9:00 AM");
    expect(times([group(1, "8:00 AM")])?.value).toBe("Round 1, from 8:00 AM");
  });

  it("one minute is a minute", () => {
    expect(times([group(1, "8:00 AM"), group(2, "8:01 AM")])?.value).toBe("Round 1, from 8:00 AM, every 1 minute");
  });

  it("a sheet that is not even says no interval: a moved group or a starter's gap is not 'every 10 minutes' (T2)", () => {
    expect(times([group(1, "8:00 AM"), group(2, "8:10 AM"), group(3, "8:30 AM")])?.value).toBe("Round 1, from 8:00 AM");
    expect(times([group(1, "8:00 AM"), group(2, "8:10 AM"), group(3, "8:20 AM"), group(4, "8:31 AM")])?.value).toBe("Round 1, from 8:00 AM");
    // A time nobody can read is a gap nobody can vouch for.
    expect(times([group(1, "8:00 AM"), group(2, "8:10 AM"), group(3, "after lunch")])?.value).toBe("Round 1, from 8:00 AM");
  });

  it("two tees, each even: the interval is the first group's tee's own, and the other tee's groups are not gaps in it", () => {
    expect(times([group(1, "8:00 AM", 1), group(2, "8:00 AM", 10), group(3, "8:10 AM", 1), group(4, "8:10 AM", 10), group(5, "8:20 AM", 1)])?.value).toBe("Round 1, from 8:00 AM, every 10 minutes");
  });

  it("no sheet saved says so, names its round, and keeps its Change; a round that takes no sheet has no Times line (T5)", () => {
    expect(times([])).toMatchObject({ value: "Round 1: no tee times yet", lit: false, change: { href: room(c, "setup-draw") } });
    expect(publishLines(factsOf(c, { times: { round: "", groups: [], held: null } })).lines.find((l) => l.key === "times")?.value).toBe(NO_TIMES_YET);
    expect(times(null)).toBeUndefined();
    expect(publishLines(factsOf(c, { times: null })).lines).toHaveLength(5);
  });
});

describe("Times, a saved sheet that leaves somebody with no group: the press does not publish it, so the line never gives its times (29 Dec 2026)", () => {
  const c = draft();
  const times = (over: Partial<NonNullable<PublishLineFacts["times"]>>) =>
    publishLines(factsOf(c, { times: { round: "Round 1", groups: SHEET, held: null, ...over } })).lines.find((l) => l.key === "times");
  /** The words, typed from the page: what she reads before the press, and what the press itself says after it. */
  const HELD: [string, string, number, string][] = [
    ["1 left out", "Round 1", 1, "Round 1's tee times are not published: 1 player has no group."],
    ["3 left out", "Round 1", 3, "Round 1's tee times are not published: 3 players have no group."],
    ["a round with no label", "", 1, "The tee times are not published: 1 player has no group."],
    ["a league", "Week 1", 1, "Week 1's tee times are not published: 1 player has no group."],
  ];

  for (const [what, label, n, words] of HELD) {
    it(`${what}: the press's own sentence comes out of one place`, () => {
      expect(heldSays(label, n)).toBe(words);
    });
    it(`${what}: the line says it, though the sheet has a first time, and keeps its Change`, () => {
      expect(times({ round: label, held: words })).toMatchObject({ value: words, lit: false, change: { says: "Change", href: room(c, "setup-draw") } });
    });
  }

  it("said first: also with no groups handed in, never 'no tee times yet' of a sheet that is saved", () => {
    expect(times({ groups: [], held: HELD[0][3] })?.value).toBe(HELD[0][3]);
  });

  it("CONTROL: nobody left out, the sheet's own first time; a first group taken off, the next one's", () => {
    expect(times({})?.value).toBe("Round 1, from 8:00 AM, every 10 minutes");
    expect(times({ groups: SHEET.slice(1) })?.value).toBe("Round 1, from 8:10 AM, every 10 minutes");
    expect(times({ groups: [] })?.value).toBe("Round 1: no tee times yet");
  });

  it("nobody else types the sentence, and `held` may not be left out", () => {
    for (const f of ["src/lib/domain/publish-lines.ts", "src/lib/domain/publish-line-facts.ts", "src/lib/services/publish-lines.ts", "src/components/launch/BoxLook.tsx", "src/components/launch/LaunchConfirm.tsx"]) {
      expect(readSource(f), f).not.toContain("not published:");
    }
    expect(readSource("src/lib/domain/publish-to-players.ts"), "CONTROL: it is typed here").toContain("not published:");
    expect(readSource("src/lib/domain/publish-lines.ts")).toMatch(/\bheld: /);
  });
});

describe("each Change opens the room that line is changed in, at that line", () => {
  const c = draft();
  const by = Object.fromEntries(publishLines(factsOf(c)).lines.map((l) => [l.key, l]));

  it("every line but Ties has one, and they all say Change", () => {
    for (const key of ["players", "times", "round", "tees", "allowance"]) expect(by[key].change?.says, key).toBe("Change");
    expect(by.ties.change).toBeNull();
  });

  it("the rooms are the stops' own: Entries, Tee times & draw, Rounds & formats, Event details", () => {
    expect(by.players.change?.href).toBe(room(c, "setup-entries"));
    expect(by.times.change?.href).toBe(room(c, "setup-draw"));
    expect(by.round.change?.href).toBe(`${room(c, "setup-rounds")}?round=r1`);
    expect(by.tees.change?.href).toBe(`${room(c, "setup-details")}?open=tees`);
    expect(by.allowance.change?.href).toBe(`${room(c, "setup-rounds")}?open=allowance`);
  });

  it("the room's own reader opens that line: the round's row, the Allowance row, the Tees row", () => {
    expect(rowForDoor(by.round.change!.href)).toBe("round-r1");
    expect(rowForDoor(by.allowance.change!.href)).toBe("allowance");
    expect(eventRowAskedFor(new URLSearchParams(by.tees.change!.href.split("?")[1]).get("open"))).toBe("tees");
  });

  it("a family with no such stop has no Change for that line, and a round's id is sent whole", () => {
    // A cup and a league have no draw stop of their own (`STOP_ORDER`).
    const cup = draft("teamCup");
    expect(nextOf(cup).stops.some((s) => s.key === "setup-draw"), "CONTROL").toBe(false);
    expect(publishLines(factsOf(cup)).lines.find((l) => l.key === "times")?.change).toBeNull();
    expect(publishLines(factsOf(c, { stops: [] })).lines.every((l) => l.change === null)).toBe(true);
    expect(publishLines(factsOf(c, { round: { id: "zz a&b", says: "Stroke play, 18 holes" } })).lines.find((l) => l.key === "round")?.change?.href).toBe(`${room(c, "setup-rounds")}?round=zz%20a%26b`);
  });
});

describe("refused: the machine's sentence and its way out, and the line at fault lit only where that is certain", () => {
  const owedOn = (on: TeesOwed["on"]): TeesOwed => ({ rounds: [{ id: "r1", label: "Round 1" }], on });

  it("nobody entered: the machine's words, its way out to Entries, and the Players line lit", () => {
    const c = draft("stroke", (f) => ({ ...f, confirmed: 0 }));
    const { lines, stopped } = publishLines(factsOf(c));
    expect(stopped).toEqual({ says: c.status.nextAction!.disabledBecause, wayOut: c.status.nextAction!.wayOut });
    expect(stopped?.says).toContain("Nobody is entered yet");
    expect(stopped?.wayOut?.href).toBe(room(c, "setup-entries"));
    expect(lines.filter((l) => l.lit).map((l) => [l.key, l.value])).toEqual([["players", "0 confirmed"]]);
  });

  it("the tees not chosen, asked on Event details: the Tees line is lit and the way out is the machine's own", () => {
    const c = draft("stroke", (f) => ({ ...f, teesOwed: owedOn("event") }));
    const { lines, stopped } = publishLines(factsOf(c, { tees: "Not chosen yet" }));
    expect(stopped?.says).toBe(teesRefusal(owedOn("event")));
    expect(stopped?.wayOut?.href).toBe("/event#default-tee");
    expect(lines.filter((l) => l.lit).map((l) => [l.key, l.value])).toEqual([["tees", "Not chosen yet"]]);
  });

  it("the tees asked on a round: still the Tees line, never the Round line the way out happens to open", () => {
    const c = draft("stroke", (f) => ({ ...f, teesOwed: owedOn("round") }));
    expect(publishLines(factsOf(c)).stopped?.wayOut?.href).toBe("/stages?round=r1");
    expect(lit(c, { tees: "Not chosen yet" })).toEqual(["tees"]);
  });

  it("the lit line's Change is the way out's own door: one fault, one door (T3)", () => {
    const byKey = (c: Cell, over: Partial<PublishLineFacts> = {}) => Object.fromEntries(publishLines(factsOf(c, over)).lines.map((l) => [l.key, l]));
    const onRound = byKey(draft("stroke", (f) => ({ ...f, teesOwed: owedOn("round") })), { tees: "Not chosen yet" });
    expect(onRound.tees.change).toEqual({ says: "Change", href: "/stages?round=r1" });
    const onEvent = byKey(draft("stroke", (f) => ({ ...f, teesOwed: owedOn("event") })), { tees: "Not chosen yet" });
    expect(onEvent.tees.change?.href).toBe("/event#default-tee");
    // The lines that are not at fault keep their own rooms.
    expect(onRound.allowance.change?.href).toBe(`${room(draft(), "setup-rounds")}?open=allowance`);
    expect(onEvent.players.change?.href).toBe(room(draft(), "setup-entries"));
    // Refused with no way out: the lit line keeps the door its own tees are chosen at.
    const c = draft("stroke", (f) => ({ ...f, teesOwed: owedOn("round") }));
    const none = byKey(c, { tees: "Not chosen yet", launch: { ...launchOf(c), wayOut: null } });
    expect(none.tees).toMatchObject({ lit: true, change: { href: "/stages?round=r1" } });
  });

  it("tees owed: the line's Change opens the place they are chosen, lit or not: the event's own, or the FIRST owed round's in play order", () => {
    const later: TeesOwed = { rounds: [{ id: "r2", label: "Round 2" }, { id: "r3", label: "Round 3" }], on: "round" };
    // Refused for its dates, so the Tees line is not lit and the way out is not the tees'.
    const c = draft("stroke", (f) => ({ ...f, dated: false }));
    const tees = (teesOwed: TeesOwed | null) => publishLines(factsOf(c, { teesOwed, tees: "zz as its screen says it" })).lines.find((l) => l.key === "tees");
    expect(tees(later)).toMatchObject({ lit: false, change: { says: "Change", href: "/stages?round=r2" } });
    expect(tees(owedOn("event"))).toMatchObject({ lit: false, change: { href: "/event#default-tee" } });
    // One door: the machine's own way out for the same tees.
    expect(tees(later)?.change?.href).toBe(teesWayOut(later).href);
    expect(tees(null)?.change?.href, "CONTROL: nothing owed, Event details' own Tees row").toBe(`${room(c, "setup-details")}?open=tees`);
  });

  it("no dates: the box is stopped and no line is lit, because no line holds the dates", () => {
    const c = draft("stroke", (f) => ({ ...f, dated: false }));
    const { stopped } = publishLines(factsOf(c));
    expect(stopped?.says).toContain("has no dates");
    expect(stopped?.wayOut?.href).toBe(room(c, "setup-details"));
    expect(lit(c)).toEqual([]);
  });

  it("no dates AND no tees chosen: the refusal is the dates', so the Tees line is not blamed for it", () => {
    const c = draft("stroke", (f) => ({ ...f, dated: false, teesOwed: owedOn("event") }));
    expect(publishLines(factsOf(c)).stopped?.says).toContain("has no dates");
    expect(lit(c, { tees: "Not chosen yet" })).toEqual([]);
  });

  it("no round yet (the machine's answer written by hand here): the Round line says so, is lit, and opens the room with no round named", () => {
    const c = draft();
    const none: PublishLineFacts["launch"] = { enabled: false, refusal: "There are no rounds yet, so there is nothing to play. Add a round on Rounds & formats, then publish.", wayOut: { says: "Open Rounds & formats", href: "/stages" } };
    const { lines } = publishLines(factsOf(c, { round: null, allowance: null, ties: null, times: null, launch: none }));
    expect(lines.find((l) => l.key === "round")).toEqual({ key: "round", label: "Round", value: NO_ROUND_YET, change: { says: "Change", href: room(c, "setup-rounds") }, lit: true });
    expect(lines.filter((l) => l.lit)).toHaveLength(1);
  });

  it("a line with an answer is never lit for a refusal about something else in its room", () => {
    const c = draft();
    const card: PublishLineFacts["launch"] = { enabled: false, refusal: "Round 1 has no course card to score against.", wayOut: { says: "Open Rounds & formats", href: "/stages" } };
    expect(lit(c, { launch: card })).toEqual([]);
    expect(publishLines(factsOf(c, { launch: card })).stopped).toEqual({ says: card.refusal, wayOut: card.wayOut });
  });

  it("refused with no sentence says the launch's own fallback, never nothing", () => {
    const c = draft();
    expect(publishLines(factsOf(c, { launch: { enabled: false, refusal: null, wayOut: null } })).stopped).toEqual({ says: LAUNCH_WORDS.refused, wayOut: null });
  });

  it("while Publish may be pressed nothing is lit, whatever else is handed in", () => {
    const c = draft();
    expect(lit(c, { teesOwed: owedOn("event"), tees: "Not chosen yet", confirmed: 0, round: null })).toEqual([]);
  });
});

describe("ruling 19: the sentence above the outlined Publish button, beside a wait", () => {
  const waiting = { key: "waiting" } as const;

  it("is the ruled sentence, word for word", () => {
    expect(PUBLISH_NOW).toBe("If you’d rather not wait, you can publish to players now.");
  });

  it("a wait, Publish offered beside it, and the machine would take it: said", () => {
    expect(publishNowSays({ job: waiting, offered: true, launch: { enabled: true } })).toBe(PUBLISH_NOW);
  });

  it("refused: no sentence (and no button: a button that refuses is never drawn)", () => {
    expect(publishNowSays({ job: waiting, offered: true, launch: { enabled: false } })).toBeNull();
  });

  it("not offered here, or to somebody handed no box (an assistant, an archived event): no sentence", () => {
    expect(publishNowSays({ job: waiting, offered: false, launch: { enabled: true } })).toBeNull();
    expect(publishNowSays({ job: waiting, offered: true, launch: null })).toBeNull();
  });

  it("a job that is not a wait has nothing to rather not wait for", () => {
    for (const key of ["setup", "publish", "draw", "close-entries"] as const) expect(publishNowSays({ job: { key }, offered: true, launch: { enabled: true } }), key).toBeNull();
  });

  it("the ruling's three cases, on the machine's own answers", () => {
    // 1. Draft, entries open to a day ahead, entered, dated, card good: the heading stays word for word, and the sentence is said.
    const open = cellOf("stroke", "setting-up")!;
    const n = nextOf(open);
    expect(n.job.text).toBe(`Entries close ${day("2026-11-10")} · nothing to do until then`);
    expect(n.launchOffered).toBe(true);
    expect(publishNowSays({ job: n.job, offered: n.launchOffered, launch: launchOf(open) })).toBe(PUBLISH_NOW);
    // 2. The same with no dates: publishing is refused, so no sentence.
    const undated = cellOf("stroke", "setting-up", (f) => ({ ...f, dated: false }))!;
    expect(launchOf(undated).enabled).toBe(false);
    expect(publishNowSays({ job: nextOf(undated).job, offered: nextOf(undated).launchOffered, launch: launchOf(undated) })).toBeNull();
    // 3. Published, Round 1 six days ahead: the same quiet heading, and Publish is not offered at all.
    const published = cellOf("stroke", "upcoming")!;
    const p = nextOf(published);
    expect(p.job.text).toContain("nothing to do until then");
    expect(p.launchOffered).toBe(false);
    expect(publishNowSays({ job: p.job, offered: p.launchOffered, launch: null })).toBeNull();
  });
});
