import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KnockoutTies } from "@/components/KnockoutTies";
import { thirdPlaceCard, type EntryTie } from "@/lib/domain/knockout-ties";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * A PRESS ON THE PLAY-OFF FOR THIRD IS ANSWERED ON ITS CARD (19 Dec 2026), as a press on any other tie is.
 *
 * Every one of these presses has the page drawn again by the server, and the play-off is then in another state: cleared, it is
 * ready to play; recorded, it is decided. What the card says of the press has to be there after that drawing. So the real list is
 * on a page that is drawn again from the match as the club now holds it, through the real `thirdPlaceCard`, with the new page
 * there before the answer is heard and after it.
 */
const club = vi.hoisted(() => ({
  /** Which comes first: the page drawn again, or the press hearing its answer. */
  first: "page" as "page" | "answer",
  playOff: (_holes: ("A" | "B" | "H" | null)[]): void => {},
  tie: (_state: "to-play" | "decided"): void => {},
}));
const taken = vi.hoisted(() => async <T,>(drawAgain: () => void, answer: T): Promise<T> => {
  if (club.first === "page") drawAgain();
  else setTimeout(drawAgain, 20);
  return answer;
});
vi.mock("@/app/actions/tournament", () => {
  const unused = async () => ({ ok: true });
  return {
    clearMatch: () => taken(() => club.playOff([null, null, null, null]), { ok: true }),
    keepMyMatchResult: () => taken(() => club.playOff(["H", "A", "A", null]), { ok: true }),
    recordTieResult: unused, approveBracketReport: unused, rejectBracketReport: unused,
  };
});
vi.mock("@/app/actions/knockout-results", () => ({
  undoTieResult: () => taken(() => club.tie("to-play"), { ok: true, said: "Cat Xx beat Dee Ww 2&1" }),
}));

const n = null;
const BLANK: HoleResult[] = [n, n, n, n];
/** "2&1" over four holes, by hand: two up with one to play is over on the 3rd. */
const TWO_AND_ONE: HoleResult[] = ["H", "A", "A", n];
const NAMES: Record<string, string> = { a: "Ann Zz", b: "Ben Yy" };
const semi = (state: "to-play" | "decided"): EntryTie => ({
  key: "winners-0-0", round: "Semi-finals", a: { id: "c", name: "Cat Xx" }, b: { id: "d", name: "Dee Ww" }, state, winnerId: state === "decided" ? "c" : "", margin: state === "decided" ? " 2&1" : "", report: null,
});

function Page({ opensOn }: { opensOn: HoleResult[] }) {
  const [holes, setHoles] = useState(opensOn);
  const [tie, setTie] = useState<"to-play" | "decided">("decided");
  club.playOff = setHoles;
  club.tie = setTie;
  const thirdPlace = thirdPlaceCard([{ id: "m1", round: 0, playerAId: "a", playerBId: "b", holes: JSON.stringify(holes) }], (id) => NAMES[id], false);
  return <KnockoutTies ties={[semi(tie)]} waiting={0} thirdPlace={thirdPlace} />;
}

let phone: Awaited<ReturnType<typeof pressable>>;
const wait = () => act(async () => void (await vi.advanceTimersByTimeAsync(100)));
const press = async (name: string) => {
  phone.press(phone.button(name));
  await wait();
};

beforeEach(async () => {
  vi.useFakeTimers();
  phone = await pressable(<i />);
});
afterEach(() => {
  phone.close();
  vi.useRealTimers();
});

describe.each(["page", "answer"] as const)("a press on the play-off for third, the %s first", (first) => {
  beforeEach(() => void (club.first = first));

  it("Clear the result: the card says it was taken back", async () => {
    phone.show(<Page opensOn={TWO_AND_ONE} />);
    expect(phone.text(), "CONTROL: it is decided").toContain("Ann Zz won: third place.");
    await press("Change result, play-off for third");
    await press("Clear the result");
    expect(phone.button("Ann Zz won").props.disabled, "CONTROL: it is ready to be recorded again").toBeFalsy();
    expect(phone.text()).toContain("Taken back: the play-off has no result. Record it again below.");
  });

  it("recorded: the card says who is third", async () => {
    phone.show(<Page opensOn={BLANK} />);
    phone.fire(phone.find("the margin", (x) => x.nodeName === "INPUT" && x.getAttribute("aria-label") === "Margin, Ann Zz v Ben Yy"), "onChange", { target: { value: "2&1" } });
    await press("Ann Zz won");
    expect(phone.text(), "CONTROL: it is decided").toContain("Ann Zz won: third place.");
    expect(phone.text()).toContain("Play-off for third: Ann Zz is third.");
  });

  it("CONTROL: a tie beside it, taken back, says so after the same drawing", async () => {
    phone.show(<Page opensOn={TWO_AND_ONE} />);
    await press("Change result, Cat Xx v Dee Ww");
    expect(phone.button("Cat Xx won").props.disabled, "CONTROL: it is ready to be recorded again").toBeFalsy();
    expect(phone.text()).toContain("Taken back: Cat Xx beat Dee Ww 2&1. Record it again below.");
  });
});
