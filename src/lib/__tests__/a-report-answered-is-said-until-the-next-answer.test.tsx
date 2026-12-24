import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * WHAT A PLAYER'S REPORT SAID IS SHOWN ONCE A SCREEN, UNTIL THE NEXT ANSWER (Golf Product Lead, 24 Dec 2026, sixteenth sheet, item 4, and
 * its addendum, 8). A result recorded while a report waited is answered with words about it. They follow the screen's own yes, stay when
 * the save draws the page again, and come down with the next answer to any press on a tie on that screen, a yes or a no, on whichever tie.
 * So they do with an answer to the Bracket's set-up presses (second addendum, G1): the flights, the arrangement, the play-by dates, and the round opened again
 * for a player disqualified in the draw. One of those can make the draw again, and the words would be of a tie no longer in it.
 *
 * The real screens on an answer given here. What the club says, and when, is `a-report-the-desk-answers-is-told.audit.test.ts`'s.
 */
type Answer = { ok: boolean; error?: string; said?: string; draw?: string; report?: string; winnerId?: string };
const club = vi.hoisted(() => ({ sent: [] as string[], answer: { ok: true } as { ok: boolean; error?: string; said?: string; draw?: string; report?: string; winnerId?: string } }));
/** Which of the Bracket's two views the address names. */
const address = vi.hoisted(() => ({ view: "" }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(address.view ? { view: address.view } : {}),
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
  pressed([
    "approveBracketReport", "clearMatch", "keepMyMatchResult", "recordTieResult", "rejectBracketReport", "setBracketResult", "setBracketWinner",
    // The set-up on the Bracket.
    "clearFlights", "divideIntoFlights", "moveFlightPlayer", "renameFlight", "reseedFlight", "setBracketMode", "setKnockoutPlayBy", "setRoundClosed",
  ]),
);
vi.mock("@/app/actions/knockout-results", () => pressed(["checkTheDraw", "recordWinnerWithoutAMatch", "takeBackWinnerWithoutAMatch", "undoTieResult"]));

import { BracketClient } from "@/components/BracketClient";
import { BracketFlights } from "@/components/BracketFlights";
import { BracketModePicker } from "@/components/BracketModePicker";
import { BracketReports } from "@/components/BracketReports";
import { DisqualifiedInDrawAdvice } from "@/components/DisqualifiedInDrawAdvice";
import { DrawNotChecked } from "@/components/DrawNotChecked";
import { KnockoutPlayByForm } from "@/components/KnockoutPlayByForm";
import { KnockoutTies } from "@/components/KnockoutTies";
import { KnockoutToPlay } from "@/components/KnockoutToPlay";
import { LoneFlightNote } from "@/components/LoneFlightNote";
import { HoldsTheLastAnswer } from "@/components/ReportAnswered";
import { buildBracket } from "@/lib/domain/bracket";
import type { EntryTie } from "@/lib/domain/knockout-ties";
import type { Player } from "@/lib/domain/types";
import { act, pressable, type Pressable } from "./pressable";

const people: Player[] = ["Ann Zed", "Bob Zed", "Cal Zed", "Dee Zed"].map((name, i) => ({ id: `p${i + 1}`, name, handicap: i, seed: i + 1, groupId: null }));
const [ANN, BOB, CAL, DEE] = people;
const FIRST = "winners-0-0";
const SECOND = "winners-0-1";
const TOLD = "Dee Zed reported beating Ann Zed 1 up at 10:05. That report was set aside: Ann Zed is recorded as the winner. Ask both players if you had not seen it.";
const YES: Answer = { ok: true, said: "Semi-finals: Ann Zed beat Dee Zed" };

let screen: Awaited<ReturnType<typeof pressable>>;
const settled = () => act(() => new Promise<void>((r) => void setTimeout(r, 0)));
beforeEach(() => {
  club.sent.length = 0;
  address.view = "";
});
afterEach(() => screen.close());

/** The words about a report, wherever the screen has them. */
const told = () => screen.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("data-report-answered") !== null);
const answers = async (answer: Answer, press: () => void): Promise<void> => {
  club.answer = answer;
  const before = club.sent.length;
  press();
  await settled();
  await settled();
  expect(club.sent.length, "SET-UP: one press was sent and answered").toBe(before + 1);
};
function isTold(when: string): void {
  const [words, ...more] = told();
  expect(words?.textContent, `${when}: what the report said`).toBe(TOLD);
  expect(more, `${when}: said once`).toEqual([]);
  expect(words.getAttribute("role"), `${when}: a screen reader is told`).toBe("status");
  expect(words.style.overflowWrap, `${when}: the longest name wraps at 320`).toBe("anywhere");
}

const entryTie = (key: string, a: Player, b: Player, winnerId = "", report: EntryTie["report"] = null): EntryTie => ({
  key, round: "Semi-finals", a: { id: a.id, name: a.name }, b: { id: b.id, name: b.name }, state: winnerId ? "decided" : report ? "reported" : "to-play", winnerId, margin: "", report,
});
const reportOf = (who: Player) => ({ winnerId: who.id, winner: who.name, margin: "", reportedBy: who.name, reportedById: who.id, result: "" });
const scoreEntry = (annWon: boolean) => <KnockoutTies ties={[entryTie(FIRST, ANN, DEE, annWon ? ANN.id : ""), entryTie(SECOND, BOB, CAL, "", reportOf(CAL))]} waiting={1} />;

describe("Score entry's list of ties", () => {
  const annWins = async () => {
    screen = await pressable(scoreEntry(false));
    await answers({ ...YES, report: TOLD }, () => screen.press(screen.button("Ann Zed won")));
    isTold("as the answer comes");
    screen.show(scoreEntry(true));
    await settled();
    isTold("once the save has drawn the page again");
    expect(screen.text().indexOf("goes through."), "after the usual yes").toBeLessThan(screen.text().indexOf(TOLD));
  };
  const NEXT: { next: string; answer: Answer; press: () => void }[] = [
    { next: "another tie is recorded", answer: YES, press: () => screen.press(screen.button("Bob Zed won")) },
    { next: "another tie is refused", answer: { ok: false, error: "zz no" }, press: () => screen.press(screen.button("Bob Zed won")) },
    { next: "a report is approved", answer: { ok: true, winnerId: CAL.id }, press: () => screen.press(screen.button("Approve: Cal Zed won Bob Zed v Cal Zed")) },
    { next: "the same tie is taken back", answer: YES, press: () => screen.press(screen.button("Undo, Ann Zed v Dee Zed")) },
  ];
  it.each(NEXT)("the words stay until the next answer: $next", async ({ answer, press }) => {
    await annWins();
    await answers(answer, press);
    expect(told(), "the last tie's words are still up beside another answer").toEqual([]);
  });
  it("another tie's words take their place, on that tie", async () => {
    await annWins();
    await answers({ ...YES, report: "zz Cal's words" }, () => screen.press(screen.button("Bob Zed won")));
    expect(told().map((n) => n.textContent)).toEqual(["zz Cal's words"]);
  });
  it("CONTROL: a yes that says nothing of a report shows nothing", async () => {
    screen = await pressable(scoreEntry(false));
    await answers(YES, () => screen.press(screen.button("Ann Zed won")));
    expect(screen.text(), "CONTROL: the usual yes").toContain("Semi-finals: Ann Zed goes through.");
    expect(told()).toEqual([]);
  });
});

describe("the Bracket: one place for the reports, To play and the draw", () => {
  const nobody = buildBracket("consolation", [], {});
  /** The page as it is put together: everything pressed on it, the set-up and the ties, inside the one place. */
  const bracket = (winners: Record<string, string>) => {
    const drawn = buildBracket("winners", people, winners);
    const ties = drawn.rounds[0].matches.filter((m) => !m.winnerId).map((m) => ({ key: m.key, a: { id: m.a.playerId!, name: m.a.name }, b: { id: m.b.playerId!, name: m.b.name } }));
    return (
      <HoldsTheLastAnswer>
        <DrawNotChecked owed="2026-12-24T10:00:00.000Z" />
        <BracketModePicker mode="flights" secondLabel="" readOnly={false} />
        <DisqualifiedInDrawAdvice rows={[{ playerId: "p8", said: "Gus Zed is disqualified, and in the draw.", round: { stageId: "s1", name: "Round 1", open: false } }]} card />
        <BracketFlights
          fieldSize={4} criteria={[]} shapes={[]} criterion="handicap" again={{ press: "start", criterion: "handicap", counts: [] }}
          flights={[{ name: "Flight A", size: 4, byes: 0, rounds: 2, players: people.map((p) => ({ id: p.id, name: p.name, index: "" })) }]}
          unplaced={[]} madeTheCut={false} cutOut={[]} published={false} departed={[]} lockBy={null} readOnly={false} finished={false}
        />
        <BracketReports rows={[{ key: SECOND, round: "Semi-finals", a: BOB.name, b: CAL.name, winner: CAL.name, winnerId: CAL.id, result: "", reportedBy: CAL.name, reportedById: CAL.id }]} />
        <LoneFlightNote lone={{ flight: "Flight B", key: "consolation-0-0", playerId: "p9", player: "Eve Zed", recorded: false, left: false }} choices="one-bracket" finished={false} />
        <BracketClient
          winners={drawn}
          consolation={nobody}
          seeded={[true, false]}
          results={{}}
          toPlay={
            <>
              <KnockoutToPlay waiting={1} groups={[{ draw: "", round: "Semi-finals", playBy: null, ties }]} />
              <KnockoutPlayByForm stageId="s2" rounds={[{ fromFinal: 0, label: "Final" }]} dates={{}} />
            </>
          }
        />
      </HoldsTheLastAnswer>
    );
  };
  const onTheTie = (key: string, n: Pressable): boolean => n.getAttribute("data-tie") === key || (n.parentNode !== null && onTheTie(key, n.parentNode));
  const seat = (key: string, name: string) => screen.find(`${name}'s place`, (n) => n.nodeName === "BUTTON" && n.getAttribute("class") === "bracket-seat" && n.textContent.startsWith(name) && onTheTie(key, n));
  const record = (key: string, a: Player, b: Player) => {
    screen.fire(screen.find(`${a.name} won`, (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.props.name === `won-${key}` && n.props.value === a.id), "onChange");
    screen.fire(screen.find("the tie's form", (n) => n.nodeName === "FORM" && n.getAttribute("aria-label") === `Result, ${a.name} v ${b.name}`), "onSubmit", { preventDefault: () => {} });
  };
  const ANN_IS_IN = { [FIRST]: ANN.id };
  const looksAt = async (view: "" | "draw") => {
    address.view = view;
    screen.show(bracket(ANN_IS_IN));
    await settled();
  };
  const annWinsFrom = async (view: "" | "draw") => {
    address.view = view;
    screen = await pressable(bracket({}));
    await answers({ ...YES, report: TOLD }, () => (view === "draw" ? screen.press(seat(FIRST, ANN.name)) : record(FIRST, ANN, DEE)));
    isTold("as the answer comes");
    await looksAt(view);
    isTold("once the save has drawn the page again");
  };

  it.each([
    { from: "To play", view: "", other: "draw" },
    { from: "the draw", view: "draw", other: "" },
  ] as const)("$from: the words are still up when the other view is looked at, and when she comes back", async ({ view, other }) => {
    await annWinsFrom(view);
    await looksAt(other);
    isTold("on the other view");
    await looksAt(view);
    isTold("back on the first");
  });

  const NEXT: { next: string; view: "" | "draw"; answer: Answer; press: () => void }[] = [
    { next: "another tie recorded from To play", view: "", answer: YES, press: () => record(SECOND, BOB, CAL) },
    { next: "another tie refused from To play", view: "", answer: { ok: false, error: "zz no" }, press: () => record(SECOND, BOB, CAL) },
    { next: "another name pressed on the draw", view: "draw", answer: { ok: true }, press: () => screen.press(seat(SECOND, BOB.name)) },
    { next: "another name refused on the draw", view: "draw", answer: { ok: false, error: "zz no" }, press: () => screen.press(seat(SECOND, BOB.name)) },
    { next: "a report approved", view: "", answer: { ok: true, winnerId: CAL.id }, press: () => screen.press(screen.button("Approve: Cal Zed won Bob Zed v Cal Zed")) },
    { next: "a report turned down", view: "draw", answer: { ok: true, said: "zz" }, press: () => screen.press(screen.button("Turn down the report of Bob Zed v Cal Zed")) },
    { next: "the draw checked", view: "", answer: { ok: true, said: "zz" }, press: () => screen.press(screen.button("Check the draw")) },
    {
      next: "a flight's only player recorded",
      view: "",
      answer: { ok: true },
      // One press and one confirm.
      press: () => {
        screen.press(screen.button(/Record Eve Zed as the winner$/));
        screen.press(screen.button(/Record Eve Zed as the winner$/));
      },
    },
    {
      next: "a margin saved beside the winner",
      view: "draw",
      answer: { ok: true },
      press: () => {
        const box = screen.find("Ann's margin", (n) => n.nodeName === "INPUT" && (n.getAttribute("aria-label") ?? "").startsWith("Result of Ann Zed v Dee Zed"));
        box.value = "3&2";
        screen.fire(box, "onBlur", { target: box });
      },
    },
  ];
  /** The set-up presses, each answered yes and refused: G1 says "yes or refused". */
  const SET_UP: { next: string; press: () => void }[] = [
    { next: "the play-by dates", press: () => screen.press(screen.button("Save dates")) },
    { next: "a player seeded lower in a flight", press: () => screen.press(screen.button("Seed Ann Zed lower")) },
    { next: "the round opened again for a disqualified player", press: () => screen.press(screen.button(/Reopen Round 1$/)) },
    {
      next: "the arrangement",
      // Opened, then one chosen: only the second is sent.
      press: () => {
        screen.press(screen.button("Change"));
        screen.press(screen.button(/^One bracket/));
      },
    },
  ];
  const ANSWERED = [
    { how: "yes", answer: { ok: true } },
    { how: "refused", answer: { ok: false, error: "zz no" } },
  ];
  it.each([...NEXT, ...SET_UP.flatMap(({ next, press }) => ANSWERED.map(({ how, answer }) => ({ next: `${next}, ${how}`, view: "" as const, answer, press })))])(
    "the words come down with the next answer: $next",
    async ({ view, answer, press }) => {
      await annWinsFrom(view);
      await answers(answer, press);
      expect(told(), "an older press's words are still up beside another answer").toEqual([]);
    },
  );

  // The ruling's own row (second addendum, G1), and its control: typing a date is not a press, and nothing has been answered.
  it("G1. Ann is recorded on the draw, and a play-by date saved on To play takes the words down", async () => {
    await annWinsFrom("draw");
    await looksAt("");
    screen.fire(screen.find("the Final's date", (n) => n.nodeName === "INPUT" && n.props.type === "date"), "onChange", { target: { value: "2027-01-16" } });
    isTold("CONTROL: a date typed and not saved");
    await answers({ ok: true }, () => screen.press(screen.button("Save dates")));
    expect(club.sent).toEqual(["setBracketWinner", "setKnockoutPlayBy"]);
    expect(told(), "the words are still up over a set-up that has changed").toEqual([]);
  });

  it.each(["", "draw"] as const)("CONTROL: a yes that says nothing of a report shows nothing (view %j)", async (view) => {
    address.view = view;
    screen = await pressable(bracket({}));
    await answers(YES, () => (view === "draw" ? screen.press(seat(FIRST, ANN.name)) : record(FIRST, ANN, DEE)));
    expect(told()).toEqual([]);
  });
});
