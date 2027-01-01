import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoundApproval } from "@/components/RoundApproval";
import { NEW_ACT_MS } from "@/components/room/useJustChanged";
import type { CardForReview } from "@/lib/domain/card-review";
import { act, pressable, type Pressable } from "./pressable";

/**
 * NO PRESS OF "APPROVE THIS ROUND" MOVES ANOTHER PLAYER'S PRESS UNDER THE SAME FINGER (1 Jan 2027).
 *
 * A card approved or reopened left its list: every row under it moved up, and a second tap reopened the next player's card. How high
 * each row is, in pixels, is `e2e/reopen-moves-nothing.spec.ts`; here it is which rows there are, in which order, and what one press,
 * or two on the same place, sends to the club.
 */
const club = vi.hoisted(() => ({ sent: [] as string[], answers: {} as Record<string, () => unknown> }));
vi.mock("@/app/actions/tournament", () => {
  const door = (name: string) => async (_stage: string, player?: string) => {
    club.sent.push([name, player].filter(Boolean).join(" "));
    return (club.answers[name] ?? (() => ({ ok: true })))();
  };
  return { approveScorecard: door("approve"), reopenScorecard: door("reopen"), approveRound: door("approve all") };
});
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: React.ReactNode }) => <a>{p.children}</a> }));

type Status = "approved" | "entered" | "certified" | "disputed";
const card = (name: string, status: Status, blank = 0): CardForReview => ({
  id: name, playerId: name, playerName: `zz-${name}`, status, holes: 18, strokes: Array.from({ length: 18 }, (_, i) => (i < blank ? null : 4)),
});
const panel = (...cards: CardForReview[]) => <RoundApproval stageId="r1" cards={cards} isAdmin costs="total" over={false} firstHole={1} />;

let screen: Awaited<ReturnType<typeof pressable>>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  Object.assign(club, { sent: [], answers: {} });
});
afterEach(() => {
  screen.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
/** The second in which nothing is taken is over. */
const aSecond = () => act(async () => void (await vi.advanceTimersByTimeAsync(NEW_ACT_MS)));
const settled = () => act(async () => void (await vi.advanceTimersByTimeAsync(1)));
/** The rows of both lists, top to bottom, by the press or the words at the end of each. */
const rows = () => screen.box.all().filter((n) => n.nodeName === "DIV" && n.childNodes[0]?.nodeName === "SPAN" && n.childNodes[0].textContent.startsWith("zz-"));
const row = (name: string) => rows().find((r) => r.textContent.startsWith(`zz-${name}`))!;
const at = (name: string): Pressable => row(name).childNodes[1];
const ends = () => rows().map((r) => `${r.childNodes[0].textContent.match(/^zz-[A-Z][a-z]+/)![0].slice(3)}: ${r.childNodes[1].textContent}`);
/** A tap as a finger makes it, whether or not the press is ready for it. */
const tap = (n: Pressable) => screen.fire(n, "onClick");

describe("Reopen", () => {
  const THREE = [card("Ada", "approved"), card("Ben", "approved"), card("Cal", "approved")];

  it("two taps where it stands reopen nobody: the first asks by name, and Keep is in the same place", async () => {
    screen = await pressable(panel(...THREE));
    const here = at("Ada");
    tap(here);
    tap(at("Ada"));
    await settled();
    expect(club.sent).toEqual([]);
    expect(at("Ada"), "Keep is another press, in another place").toBe(here);
    expect(ends()).toEqual(["Ada: Keep", "Ben: Reopen", "Cal: Reopen"]);
    expect(screen.text()).toContain("Reopen zz-Ada's card? Prizes already given on these scores are taken back, and so is the champion. Award them again after.");
    await aSecond();
    tap(at("Ada"));
    expect(screen.text()).not.toContain("Prizes already given");
    expect(club.sent).toEqual([]);
  });

  it("its yes reopens that card; the row stays where it was and offers Approve again, and no press is taken for a second", async () => {
    screen = await pressable(panel(...THREE));
    tap(at("Ada"));
    await aSecond();
    tap(screen.button("Reopen the card"));
    await settled();
    screen.show(panel(card("Ada", "entered"), THREE[1], THREE[2]));
    expect(club.sent).toEqual(["reopen Ada"]);
    expect(ends()).toEqual(["Ada: Approve again", "Ben: Reopen", "Cal: Reopen"]);
    expect(screen.text()).toContain("Approved (2)");
    expect(screen.text(), "a heading came in over the list").not.toContain("Needs attention");
    tap(at("Ada"));
    expect(club.sent, "a second tap approved the card just reopened").toEqual(["reopen Ada"]);
    tap(at("Ben"));
    expect(screen.text(), "the second tap of the yes asked about another player").not.toContain("Reopen zz-Ben's card?");
    await aSecond();
    tap(at("Ben"));
    expect(screen.text()).toContain("Reopen zz-Ben's card?");
  });

  it("a card reopened by mistake is approved again from the same row, without leaving the screen", async () => {
    screen = await pressable(panel(...THREE));
    screen.show(panel(card("Ada", "entered"), THREE[1], THREE[2]));
    await aSecond();
    tap(at("Ada"));
    await settled();
    screen.show(panel(...THREE));
    expect(club.sent).toEqual(["approve Ada"]);
    expect(ends()).toEqual(["Ada: Reopen", "Ben: Reopen", "Cal: Reopen"]);
  });
});

describe("Approve anyway", () => {
  it("the row stays where it was, says Approved and offers Reopen, which takes nothing for a second; the card under it can be approved at once", async () => {
    screen = await pressable(panel(card("Ada", "disputed"), card("Ben", "entered"), card("Cal", "approved")));
    expect(ends()).toEqual(["Ada: Approve anyway", "Ben: Approve anyway", "Cal: Reopen"]);
    tap(at("Ada"));
    await settled();
    screen.show(panel(card("Ada", "approved"), card("Ben", "entered"), card("Cal", "approved")));
    expect(ends()).toEqual(["Ada: Reopen", "Ben: Approve anyway", "Cal: Reopen"]);
    expect(row("Ada").childNodes[0].textContent).toBe("zz-AdaApproved");
    tap(at("Ada"));
    expect(screen.text(), "a second tap of Approve anyway asked to reopen").not.toContain("Reopen zz-Ada's card?");
    expect(screen.text()).toContain("Approved (2)");
    tap(at("Ben"));
    await settled();
    screen.show(panel(card("Ada", "approved"), card("Ben", "approved"), card("Cal", "approved")));
    expect(club.sent).toEqual(["approve Ada", "approve Ben"]);
    expect(screen.text(), "the heading went with the last of them").toContain("Needs attention");
    await aSecond();
    tap(at("Ada"));
    expect(screen.text(), "approved by mistake, it cannot be reopened here").toContain("Reopen zz-Ada's card?");
  });

  it("an assistant approves, and is offered no Reopen", async () => {
    const theirs = (...cards: CardForReview[]) => <RoundApproval stageId="r1" cards={cards} isAdmin={false} costs="total" over={false} firstHole={1} />;
    screen = await pressable(theirs(card("Ada", "entered"), card("Cal", "approved")));
    tap(at("Ada"));
    await settled();
    screen.show(theirs(card("Ada", "approved"), card("Cal", "approved")));
    expect(club.sent).toEqual(["approve Ada"]);
    expect(ends()).toEqual(["Ada: ", "Cal: "]);
    expect(row("Ada").childNodes[0].textContent).toBe("zz-AdaApproved");
  });

  it("a card that has changed since: certified and whole it can still be approved; one that is gone cannot, and says so", async () => {
    screen = await pressable(panel(card("Ada", "entered"), card("Ben", "entered", 1)));
    screen.show(panel(card("Ada", "certified")));
    expect(ends()).toEqual(["Ben: No card now", "Ada: Approve anyway"]);
    expect(row("Ada").textContent).toContain("Certified");
  });

  it("refused, or the signal lost: said in the row that was pressed, and the screen stays", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({ signedIn: true, reaches: true }) }));
    screen = await pressable(panel(card("Ada", "entered"), card("Ben", "entered")));
    const refusal = () => screen.find("the refusal", (n) => n.props.role === "alert");
    club.answers.approve = () => ({ ok: false, error: "This card changed." });
    tap(at("Ben"));
    await settled();
    expect(refusal().textContent).toBe("This card changed.");
    expect(refusal().parentNode, "said somewhere else").toBe(row("Ben"));
    await aSecond();
    club.answers.approve = () => {
      throw new TypeError("Failed to fetch");
    };
    tap(at("Ada"));
    await settled();
    expect(refusal().textContent).toContain("this may already have gone through");
    expect(refusal().parentNode).toBe(row("Ada"));
    expect(ends()).toEqual(["Ada: Approve anyway", "Ben: Approve anyway"]);
  });
});

it("Approve all says what it did in the place of the summary, and Approved is there before anybody is in it", async () => {
  screen = await pressable(panel(card("Ada", "certified"), card("Ben", "certified")));
  expect(screen.text()).toContain("Approved (0)");
  club.answers["approve all"] = () => ({ ok: true, approved: 2, attention: 0, changed: [] });
  screen.press(screen.button(/Approve 2 clean cards/));
  await settled();
  screen.show(panel(card("Ada", "approved"), card("Ben", "approved")));
  expect(screen.text()).toContain("Approved 2.");
  expect(screen.text()).not.toContain("Every card returned is approved");
  expect(ends()).toEqual(["Ada: Reopen", "Ben: Reopen"]);
});
