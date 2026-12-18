import { describe, it, expect } from "vitest";
import { PLAYER_HELP_GROUPS, PLAYER_HELP_TOPICS } from "../player-help";
import { START_JOBS } from "../player-start-here";
import { readSource } from "./source";

describe("the player's Help: Start here and the groups", () => {
  const ids = PLAYER_HELP_TOPICS.map((t) => t.id);

  it("Start here names four jobs and each opens a topic that exists", () => {
    expect(START_JOBS).toHaveLength(4);
    expect(new Set(START_JOBS.map((s) => s.job)).size).toBe(4);
    for (const s of START_JOBS) expect(ids, s.job).toContain(s.topic);
  });

  it("the four jobs are the first-tee jobs, in order", () => {
    expect(START_JOBS.map((s) => s.job)).toEqual(["Find your tee time", "Open your card", "Enter a score", "See the board"]);
  });

  it("every topic sits in exactly one of four groups, and none is lost", () => {
    expect(PLAYER_HELP_GROUPS).toHaveLength(4);
    const grouped = PLAYER_HELP_GROUPS.flatMap((g) => [...g.ids]);
    expect(grouped.length).toBe(ids.length);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...grouped].sort()).toEqual([...ids].sort());
  });

  it("CONTROL: a topic put in two groups, or in none, would be caught", () => {
    const twice = [...PLAYER_HELP_GROUPS.flatMap((g) => [...g.ids]), ids[0]];
    expect(new Set(twice).size).not.toBe(twice.length);
    const lost = PLAYER_HELP_GROUPS.flatMap((g) => [...g.ids]).slice(1);
    expect([...lost].sort()).not.toEqual([...ids].sort());
  });

  it("retypes no topic text: the jobs file holds no topic question or step", () => {
    const src = readSource("src/lib/player-start-here.ts");
    for (const t of PLAYER_HELP_TOPICS) expect(src).not.toContain(t.question);
  });

  it("the new buttons keep their keyboard focus ring (all: unset removes it)", () => {
    for (const f of ["src/components/PlayerStartHere.tsx", "src/components/PlayerHelpSearch.tsx"]) {
      expect(readSource(f), f).not.toMatch(/all:\s*"unset"/);
    }
  });

  it("the page draws the start card and the search from the shared pieces", () => {
    const list = readSource("src/components/PlayerHelpList.tsx");
    for (const w of ["PlayerStartHere", "PlayerHelpSearch", "answerHelp"]) expect(list).toContain(w);
    expect(readSource("src/components/PlayerStartHere.tsx")).toContain("START_JOBS");
  });
});
