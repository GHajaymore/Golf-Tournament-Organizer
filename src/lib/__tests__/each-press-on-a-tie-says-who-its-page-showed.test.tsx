import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * EACH SCREEN SENDS THE WINNER IT SHOWS WITH A PRESS ON A TIE, AND SHOWS THE REFUSAL (Golf Product Lead, 24 Dec 2026, thirteenth sheet,
 * item 4). Two staff had the same tie open; the club cannot tell a second "Ann won" from "take Ann's off" unless the page says which it
 * was. The real screens on an answer given here; what the club does with it is `two-desks-on-one-tie.audit.test.ts`'s.
 */
const club = vi.hoisted(() => ({ sent: [] as unknown[][], says: "", yes: null as Record<string, unknown> | null }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  useSearchParams: () => null,
}));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} }));
const refusing = vi.hoisted(() => (names: string[]) =>
  Object.fromEntries(
    names.map((name) => [
      name,
      async (...asked: unknown[]) => {
        club.sent.push([name, ...asked]);
        return club.yes ?? { ok: false, error: club.says };
      },
    ]),
  ),
);
vi.mock("@/app/actions/tournament", () => refusing(["approveBracketReport", "clearMatch", "keepMyMatchResult", "recordTieResult", "rejectBracketReport", "setBracketResult", "setBracketWinner"]));
vi.mock("@/app/actions/knockout-results", () => refusing(["checkTheDraw", "recordWinnerWithoutAMatch", "takeBackWinnerWithoutAMatch", "undoTieResult"]));

import { BracketClient } from "@/components/BracketClient";
import { BracketReports } from "@/components/BracketReports";
import { KnockoutTies } from "@/components/KnockoutTies";
import { KnockoutToPlay } from "@/components/KnockoutToPlay";
import { buildBracket } from "@/lib/domain/bracket";
import { scoreEntryTies, type EntryTie, type ThirdPlaceCard } from "@/lib/domain/knockout-ties";
import type { HoleResult, Player } from "@/lib/domain/types";
import { act, pressable, type Pressable } from "./pressable";

const people: Player[] = ["Ann Zed", "Bob Zed", "Cal Zed", "Dee Zed"].map((name, i) => ({ id: `p${i + 1}`, name, handicap: i, seed: i + 1, groupId: null }));
const [ANN, BOB, CAL, DEE] = people;
const KEY = "winners-0-0";

/** The ruling's sentences, written out and not imported. */
const A = "That tie already has a result: Ann Zed beat Dee Zed, so nothing was recorded. Reload to see the draw as it is.";
const B = "That result has changed since this page was loaded: Dee Zed beat Ann Zed, so nothing was taken back. Reload to see the draw as it is.";
const C = "That result was taken back since this page was loaded, so nothing was recorded. Reload to see the draw as it is.";
const NONE = "That tie has no result to take back.";
const OUT_OF_DATE = "This page is out of date, so nothing was recorded. Reload it to see the draw as it is.";

const theDraw = (winners: Record<string, string>) => (
  <BracketClient winners={buildBracket("winners", people, winners)} consolation={buildBracket("consolation", [], {})} mainLabel="Main draw" secondLabel="Plate" seeded={[true, false]} results={{}} />
);
const tie = (winnerId: string): EntryTie => ({
  key: KEY, round: "Semi-finals", a: { id: ANN.id, name: ANN.name }, b: { id: DEE.id, name: DEE.name }, state: winnerId ? "decided" : "to-play", winnerId, margin: "", report: null,
});
/** What the play-off's card was drawn from: its holes and its stroke cards. A press names them too, and who conceded (`unnamedByClear`). */
const HOLES: HoleResult[] = ["A", "H", null];
const STROKES = { A: [[4, 4, null]], B: [[5, 4, null]] };
const playOff = (over: Partial<ThirdPlaceCard>): ThirdPlaceCard => ({
  matchId: "zz-m", a: { id: DEE.id, name: DEE.name }, b: { id: CAL.id, name: CAL.name }, state: "decided", winnerId: "", stands: HOLES, strokes: STROKES, ...over,
});

/**
 * ANN'S REPORT, WAITING, as each page reads it off its row (fourteenth sheet, section 1). She typed "3 and 2", which Score entry draws as
 * 3&2 and the row keeps as she typed it: what a press says it showed is the row's own margin, or no report of hers could be answered.
 */
const ANNS_REPORT = { key: KEY, winnerId: ANN.id, result: "3 and 2", reportedBy: ANN.name, reportedById: ANN.id };
const IN_THE_LIST = { ...ANNS_REPORT, round: "Semi-finals", a: ANN.name, b: DEE.name, winner: ANN.name };
const REPORT_SHOWN = { by: ANN.id, winnerId: ANN.id, margin: "3 and 2" };
const REPORTED: { where: string; drawn: ReactElement }[] = [
  { where: "Score entry's card", drawn: <KnockoutTies ties={scoreEntryTies([{ label: "", view: buildBracket("winners", people, {}) }], [ANNS_REPORT], {}).ties} waiting={0} /> },
  { where: "the Bracket's Reported results", drawn: <BracketReports rows={[IN_THE_LIST]} /> },
];
const REPLACED = (not: string) => `That report has changed since this page was loaded: Dee Zed reported beating Ann Zed 1 up, so ${not}. Reload to see the report as it is.`;

let screen: Awaited<ReturnType<typeof pressable>>;
const settled = () => act(() => new Promise<void>((r) => void setTimeout(r, 0)));
/** On the tie itself: whoever has won it is drawn in the next round too. */
const onTheTie = (n: Pressable): boolean => n.getAttribute("data-tie") === KEY || (n.parentNode !== null && onTheTie(n.parentNode));
const seat = (of: Player) => () =>
  screen.press(screen.find(`${of.name}'s place`, (n) => n.nodeName === "BUTTON" && n.getAttribute("class") === "bracket-seat" && n.textContent.startsWith(of.name) && onTheTie(n)));
const clears = async () => {
  screen.press(screen.button("Change result, play-off for third"));
  await settled();
  screen.press(screen.button("Clear the result"));
};

const PRESSES: { where: string; drawn: ReactElement; press: () => void | Promise<void>; sends: unknown[]; says: string }[] = [
  { where: "the Bracket, showing nobody: Dee", drawn: theDraw({}), press: seat(DEE), sends: ["setBracketWinner", KEY, DEE.id, [ANN.id, DEE.id], ""], says: A },
  { where: "the Bracket, showing Ann: Ann again", drawn: theDraw({ [KEY]: ANN.id }), press: seat(ANN), sends: ["setBracketWinner", KEY, ANN.id, [ANN.id, DEE.id], ANN.id], says: B },
  { where: "the Bracket, showing Ann: Ann again, with nothing left to take back", drawn: theDraw({ [KEY]: ANN.id }), press: seat(ANN), sends: ["setBracketWinner", KEY, ANN.id, [ANN.id, DEE.id], ANN.id], says: NONE },
  { where: "the Bracket, showing Ann: Dee", drawn: theDraw({ [KEY]: ANN.id }), press: seat(DEE), sends: ["setBracketWinner", KEY, DEE.id, [ANN.id, DEE.id], ANN.id], says: C },
  {
    where: "the To play list",
    drawn: <KnockoutToPlay waiting={0} groups={[{ draw: "Main draw", round: "Semi-finals", playBy: null, ties: [{ key: KEY, a: { id: ANN.id, name: ANN.name }, b: { id: DEE.id, name: DEE.name } }] }]} />,
    press: () => {
      screen.fire(screen.find("Dee won", (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.props.value === DEE.id), "onChange");
      screen.fire(screen.find("the tie's form", (n) => n.nodeName === "FORM"), "onSubmit", { preventDefault: () => {} });
    },
    sends: ["recordTieResult", { key: KEY, players: [ANN.id, DEE.id], winnerId: DEE.id, how: "played", margin: "", showed: "" }],
    says: A,
  },
  {
    where: "a tie to play on Score entry",
    drawn: <KnockoutTies ties={[tie("")]} waiting={0} />,
    press: () => screen.press(screen.button("Dee Zed won")),
    sends: ["recordTieResult", { key: KEY, players: [ANN.id, DEE.id], winnerId: DEE.id, how: "played", margin: "", showed: "" }],
    says: A,
  },
  {
    where: "Change result on Score entry, showing Ann",
    drawn: <KnockoutTies ties={[tie(ANN.id)]} waiting={0} />,
    press: () => screen.press(screen.button("Change result, Ann Zed v Dee Zed")),
    sends: ["undoTieResult", { key: KEY, players: [ANN.id, DEE.id], showed: ANN.id }],
    says: B,
  },
  ...(
    [
      ["won by Dee", { winnerId: DEE.id }, undefined, DEE.id],
      ["conceded by Cal", { winnerId: DEE.id, concededBy: CAL.id }, CAL.id, DEE.id],
      ["halved", {}, undefined, "halved"],
      ["part played", { state: "under-way" }, undefined, "under way"],
    ] as const
  ).map(([shown, over, conceded, showed]) => ({
    where: `the play-off for third, ${shown}`,
    drawn: <KnockoutTies ties={[]} waiting={0} thirdPlace={playOff(over)} />,
    press: clears,
    sends: ["clearMatch", "zz-m", [DEE.id, CAL.id], [HOLES], conceded, STROKES, showed],
    says: "That result has changed since this page was loaded: Cal Zed beat Dee Zed, so nothing was taken back. Reload to see the draw as it is.",
  })),
  // R2, R5 and R11: both presses on a report, on both screens, say which report was on the page.
  ...REPORTED.flatMap(({ where, drawn }) => [
    { where: `Approve on ${where}, showing Ann's report`, drawn, press: () => screen.press(screen.button("Approve: Ann Zed won Ann Zed v Dee Zed")), sends: ["approveBracketReport", KEY, REPORT_SHOWN], says: REPLACED("nothing was recorded") },
    { where: `Turn down on ${where}, showing Ann's report`, drawn, press: () => screen.press(screen.button("Turn down the report of Ann Zed v Dee Zed")), sends: ["rejectBracketReport", KEY, REPORT_SHOWN], says: REPLACED("nothing was turned down") },
  ]),
];

beforeEach(() => {
  club.sent.length = 0;
  club.yes = null;
});
afterEach(() => screen.close());

const alerts = () => screen.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("role") === "alert").map((n) => n.textContent.trim());
const pressed = async (at: (typeof PRESSES)[number], says: string) => {
  club.says = says;
  screen = await pressable(at.drawn);
  await at.press();
  await settled();
};

describe("a press on a tie", () => {
  it("CONTROL: the draw is Ann v Dee and Bob v Cal", () => {
    screen = { close: () => {} } as typeof screen;
    expect(buildBracket("winners", people, {}).rounds[0].matches.map((m) => [m.a.playerId, m.b.playerId])).toEqual([[ANN.id, DEE.id], [BOB.id, CAL.id]]);
  });

  it.each(PRESSES)("$where: it says who the page showed, and the refusal is shown word for word, once", async (at) => {
    await pressed(at, at.says);
    expect(club.sent).toEqual([at.sends]);
    expect(alerts()).toEqual([at.says]);
  });

  it.each(PRESSES)("$where: a page loaded before the change is told in words, and what it shows is left as it was", async (at) => {
    await pressed(at, OUT_OF_DATE);
    expect(alerts()).toEqual([OUT_OF_DATE]);
    expect(screen.text()).toContain("Dee Zed");
  });

  /** R1. The club decides who is recorded, so the card says the club's winner. The page's own copy of the report is only what it asked for. */
  it.each([
    { recorded: "Ann, as the page showed (CONTROL)", winner: ANN },
    { recorded: "Dee", winner: DEE },
  ])("Approve on Score entry, and the club's yes names $recorded: that is who the card says goes through", async ({ winner }) => {
    club.yes = { ok: true, winnerId: winner.id };
    screen = await pressable(REPORTED[0].drawn);
    screen.press(screen.button("Approve: Ann Zed won Ann Zed v Dee Zed"));
    await settled();
    const said = screen.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("role") === "status").map((n) => n.textContent.trim());
    expect(said).toEqual([`Semi-finals: ${winner.name} goes through.`]);
    expect(alerts()).toEqual([]);
  });
});
