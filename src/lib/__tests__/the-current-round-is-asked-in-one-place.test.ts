import { readdirSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * WHICH ROUND IS BEING PLAYED IS ASKED IN ONE PLACE (F-SAMEDAY-36, 13 Dec 2026). `loadEventState` works it out, off
 * `domain/current-round.ts`, and every screen reads `boardStage`, `activeStage` or `roundOfTheDay`. The casual-round
 * warning had its own answer, "the first round dated today", so on a 36-hole day it said Round 1 all day long while the
 * rest of the app said Round 2 all day long. Both were wrong for half of it.
 *
 * TWO WALLS. The rule's own functions are called from the loader and nowhere else. And a file that holds a round's day
 * against today is named below with the question it asks, so a new one is read by somebody before it ships: which round is
 * on is never that question.
 */

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = `${dir}/${name}`;
    if (name === "__tests__") return [];
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
const SRC = files("src").map((path) => ({ path, src: readSource(path) }));

/** The rule: where it is kept, and the loader that asks it. */
const HOME = ["src/lib/domain/current-round.ts", "src/lib/services/tournament.ts"];
const asksTheRule = (src: string) => /\b(roundsOfTheDay|roundIsFinished|roundIsUnderWay|roundTheFieldIsOn|currentDatedRoundIndex|currentPlayedRoundIndex|currentRoundIndex|roundIndexAsPublished|drawnRoundRobinOfItsDay)\(/.test(src);

/** A round's day held against today, either way round. */
const holdsADayAgainstToday = (src: string) =>
  /playedOn[^;&|?\n]{0,20}(<=|>=|<|>|={2,3}|!==?) ?[\w.]*([tT]oday|\bday\b)|([tT]oday|\bday) ?(<=|>=|<|>|={2,3}|!==?) ?[\w.(]*playedOn/.test(src);

/** Each of these asks something about a round it was given, or lists rounds. None of them says which round is on. */
const ASKS_SOMETHING_ELSE: Record<string, string> = {
  "src/components/rounds/use-round-ctx.tsx": "has this round's day come",
  "src/components/StagesClient.tsx": "has this round's day come",
  "src/components/rounds/RoundsEditors.tsx": "whether the day typed differs from the day the app proposed (`draft.playedOn !== proposed.day`): no round is compared with today",
  "src/lib/domain/rounds-rows.ts": "which rounds an 'every round' change may still reach (`unplayedRounds`): not closed, no score, and once published not today's or past; the question is what may be changed, never which round is on",
  "src/lib/domain/round-under-way.ts": "has this round's day come",
  "src/lib/domain/club-calendar.ts": "the rounds in the next days, all of them",
  "src/lib/domain/tournament-status.ts": "the rounds whose day has gone by with no score",
  "src/lib/services/availability.ts": "the rounds it is too late to answer for",
  "src/lib/services/demo-club.ts": "is the demo club's one round still dated today",
  "src/lib/services/event-next.ts": "is any round today",
  "src/lib/services/tournament-clash.ts": "is any round today; which of two is asked of `loadEventState`",
};

/**
 * THE BOARD'S ROUND ON A PLAYER'S SCREEN. It waits for the field, so it is never the round he ACTS on: skins agreed on the
 * first tee of the afternoon were stored on the morning's round (the review of #1785). A player's file that reads
 * `boardStage` is named here as one that only shows the board, or asks for his own round first.
 */
const ONLY_SHOWS_THE_BOARD = ["src/app/(player)/me/board/page.tsx", "src/app/(player)/me/page.tsx"];
const actsOnTheBoardsRound = (src: string) =>
  src.includes("boardStage") && (!src.includes("ownRoundToday(") || /\bboardStage\b/.test(src.replace(/\bown \?\? state\??\.boardStage\b/g, "")));

describe("which round is being played", () => {
  it("is worked out in the loader only", () => {
    expect(SRC.filter((f) => asksTheRule(f.src)).map((f) => f.path).sort()).toEqual([...HOME].sort());
  });

  it("and a player's own round of the day in `services/me.ts` only", () => {
    const asks = SRC.filter((f) => /\bownRoundOfTheDay\(/.test(f.src)).map((f) => f.path);
    expect(asks.sort()).toEqual(["src/lib/domain/current-round.ts", "src/lib/services/me.ts"]);
  });

  it("no player's screen acts on the board's round: his own is asked first", () => {
    const found = SRC.filter((f) => f.path.startsWith("src/app/(player)/") && actsOnTheBoardsRound(f.src)).map((f) => f.path);
    expect(found.sort()).toEqual(ONLY_SHOWS_THE_BOARD);
    // CONTROL: the two it was found on, as they were, and as they are.
    expect(actsOnTheBoardsRound("const round = state?.boardStage ?? playing[playing.length - 1] ?? null;")).toBe(true);
    expect(actsOnTheBoardsRound("const own = ownRoundToday(state, id); const stage = state.boardStage ?? own;")).toBe(true);
    expect(actsOnTheBoardsRound("const own = ownRoundToday(state, id); const stage = own ?? state.boardStage ?? null;")).toBe(false);
  });

  it("no other file holds a round's day against today without saying what it asks", () => {
    const found = SRC.filter((f) => !HOME.includes(f.path) && holdsADayAgainstToday(f.src)).map((f) => f.path);
    expect(found.sort()).toEqual(Object.keys(ASKS_SOMETHING_ELSE).sort());
  });

  it("the casual-round warning asks the loader which of two rounds today", () => {
    expect(readSource("src/lib/services/tournament-clash.ts")).toMatch(/loadEventState\(event\.id\)\)\?\.boardStage/);
  });

  it("CONTROL: sees a second copy however it is written", () => {
    for (const copy of [
      "const now = stages.find((s) => cleanIsoDate(s.playedOn) === today);",
      "const now = rounds.findLast((r) => r.playedOn <= today);",
      "for (const r of rounds) if (day <= today && r.playedOn <= state.today) at = r;",
      "const on = rounds.filter((r) => today >= r.playedOn).pop();",
    ]) expect(holdsADayAgainstToday(copy), copy).toBe(true);
    expect(asksTheRule("const i = currentDatedRoundIndex(rounds, '', now, () => false);")).toBe(true);
    expect(holdsADayAgainstToday("const label = r.playedOn ? shortDate(r.playedOn, locale) : today;")).toBe(false);
  });
});
