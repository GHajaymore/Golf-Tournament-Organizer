import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A RESULT RECORDED ON A DRAW THAT WAS OWED A CHECK SAYS THAT THE DRAW HAS CHANGED (review of 24 Dec 2026, M1).
 *
 * The press asked the draw first, the draw was made again, and the tie pressed is still in it: so the result is recorded and another
 * tie holds somebody new. The club's answer carries the sentence, and every screen the Committee records a result on shows it, once,
 * beside what it always says. The real screens on an answer given here; what the club answers, and when, is
 * `a-draw-owed-a-question.test.ts`'s and `a-flight-of-one.audit.test.ts`'s.
 */
type Answer = { ok: boolean; said?: string; draw?: string };
const club = vi.hoisted(() => ({ sent: [] as string[], answer: { ok: true } as { ok: boolean; said?: string; draw?: string } }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  useSearchParams: () => null,
}));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} }));
const pressed = vi.hoisted(() => (names: string[]) =>
  Object.fromEntries(
    names.map((name) => [
      name,
      async () => {
        club.sent.push(name);
        return club.answer;
      },
    ]),
  ),
);
vi.mock("@/app/actions/tournament", () =>
  pressed(["approveBracketReport", "clearMatch", "keepMyMatchResult", "recordTieResult", "rejectBracketReport", "setBracketResult", "setBracketWinner", "undoTieResult"]),
);
vi.mock("@/app/actions/knockout-results", () => pressed(["checkTheDraw", "recordWinnerWithoutAMatch", "takeBackWinnerWithoutAMatch"]));

import { BracketClient } from "@/components/BracketClient";
import { BracketReports } from "@/components/BracketReports";
import { KnockoutTies } from "@/components/KnockoutTies";
import { KnockoutToPlay } from "@/components/KnockoutToPlay";
import { LoneFlightNote } from "@/components/LoneFlightNote";
import { buildBracket } from "@/lib/domain/bracket";
import type { EntryTie } from "@/lib/domain/knockout-ties";
import type { Player } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/** The ruling's words, written out and not imported. */
const CHANGED = "The draw has changed. Look at the Bracket and tell the players.";

const people: Player[] = ["Ann Zed", "Bob Zed", "Cal Zed", "Dee Zed"].map((name, i) => ({ id: `p${i + 1}`, name, handicap: i, seed: i + 1, groupId: null }));
const main = buildBracket("winners", people, {});
const [ANN, , , DEE] = people;
const tie = (report: EntryTie["report"]): EntryTie => ({
  key: "winners-0-0", round: "Semi-finals", a: { id: ANN.id, name: ANN.name }, b: { id: DEE.id, name: DEE.name }, state: report ? "reported" : "to-play", winnerId: "", margin: "", report,
});

let screen: Awaited<ReturnType<typeof pressable>>;
const settled = () => act(() => new Promise<void>((r) => void setTimeout(r, 0)));

/** Each screen a result is recorded on: how it is drawn, how somebody records Ann's win on it, what it sends, and whether the answer names what was recorded. */
const SCREENS: { where: string; drawn: ReactElement; records: () => void; sends: string; said?: string }[] = [
  {
    where: "a name on the Bracket",
    drawn: <BracketClient winners={main} consolation={buildBracket("consolation", [], {})} mainLabel="Main draw" secondLabel="Plate" seeded={[true, false]} results={{}} />,
    records: () => screen.press(screen.find("Ann's place", (n) => n.nodeName === "BUTTON" && n.getAttribute("class") === "bracket-seat" && n.textContent.startsWith(ANN.name))),
    sends: "setBracketWinner",
  },
  {
    where: "the To play list",
    drawn: <KnockoutToPlay waiting={0} groups={[{ draw: "Main draw", round: "Semi-finals", playBy: null, ties: [{ key: "winners-0-0", a: { id: ANN.id, name: ANN.name }, b: { id: DEE.id, name: DEE.name } }] }]} />,
    records: () => {
      screen.fire(screen.find("Ann won", (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.props.value === ANN.id), "onChange");
      screen.fire(screen.find("the tie's form", (n) => n.nodeName === "FORM"), "onSubmit", { preventDefault: () => {} });
    },
    sends: "recordTieResult",
    said: "Semi-finals: Ann Zed beat Dee Zed",
  },
  {
    where: "a tie on Score entry",
    drawn: <KnockoutTies ties={[tie(null)]} waiting={0} />,
    records: () => screen.press(screen.button("Ann Zed won")),
    sends: "recordTieResult",
    said: "Semi-finals: Ann Zed beat Dee Zed",
  },
  {
    where: "a report approved on Score entry",
    drawn: <KnockoutTies ties={[tie({ winnerId: ANN.id, winner: ANN.name, margin: " 3&2", reportedBy: DEE.name, reportedById: DEE.id, result: "3&2" })]} waiting={0} />,
    records: () => screen.press(screen.button("Approve: Ann Zed won Ann Zed v Dee Zed")),
    sends: "approveBracketReport",
  },
  {
    where: "a report approved on the Bracket",
    drawn: <BracketReports rows={[{ key: "winners-0-0", round: "Semi-finals", a: ANN.name, b: DEE.name, winner: ANN.name, winnerId: ANN.id, result: "3&2", reportedBy: DEE.name, reportedById: DEE.id }]} />,
    records: () => screen.press(screen.button("Approve: Ann Zed won Ann Zed v Dee Zed")),
    sends: "approveBracketReport",
  },
  {
    where: "the only player of a flight",
    drawn: <LoneFlightNote lone={{ flight: "Flight B", key: "consolation-0-0", playerId: ANN.id, player: ANN.name, recorded: false, left: false }} choices="one-bracket" finished={false} />,
    // One press and one confirm.
    records: () => {
      screen.press(screen.button(/Record Ann Zed as the winner$/));
      screen.press(screen.button(/Record Ann Zed as the winner$/));
    },
    sends: "recordWinnerWithoutAMatch",
    said: "Ann Zed won Flight B without a match",
  },
];

beforeEach(() => void (club.sent.length = 0));
afterEach(() => screen.close());

/** What the screen tells a person, and a screen reader, without asking for anything back. */
const told = () => screen.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("role") === "status").map((n) => n.textContent.trim());
const recorded = async (at: (typeof SCREENS)[number], answer: Answer) => {
  club.answer = answer;
  screen = await pressable(at.drawn);
  at.records();
  await settled();
  expect(club.sent, "SET-UP: it was pressed").toEqual([at.sends]);
};

describe("a result recorded on a draw that was owed a check", () => {
  it.each(SCREENS)("$where: the draw was made again, and the screen says so once", async (at) => {
    await recorded(at, { ok: true, said: at.said, draw: CHANGED });
    expect(screen.text().split(CHANGED).length - 1).toBe(1);
    expect(told().filter((s) => s.includes(CHANGED))).toHaveLength(1);
  });

  it.each(SCREENS)("CONTROL $where: the draw stands, and nothing is said of it", async (at) => {
    await recorded(at, { ok: true, said: at.said });
    expect(screen.text()).not.toContain("draw has changed");
  });
});
