import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScoresNotTakenNotice } from "@/components/entry/ScoresNotTakenNotice";
import type { ScoresNotTaken } from "@/lib/services/scores-not-taken";
import { act, pressable } from "./pressable";

/**
 * THE NOTICE ON SCORE ENTRY of scores a phone sent for a player it no longer keeps score for (24 Dec 2026): what is on the screen, and
 * what its presses do. What it is given, and what Got it writes, are on real rows in
 * `scores-for-a-player-no-longer-in-the-group.audit.test.ts`.
 */
const club = vi.hoisted(() => ({ asked: [] as unknown[][], says: { ok: true } as { ok: boolean; error?: string } }));
vi.mock("@/app/actions/tournament", () => ({
  dismissScoresNotTaken: async (...sent: unknown[]) => {
    club.asked.push(sent);
    return club.says;
  },
}));
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ refresh: () => {} }) }));

const BEA: ScoresNotTaken = { playerId: "bea", name: "zz-Bea", lines: ["zz line one of Bea's.", "zz line two of Bea's."], tail: "zz what to do about Bea's.", opens: true };
const CAT: ScoresNotTaken = { playerId: "cat", name: "zz-Cat", lines: ["zz line of Cat's."], tail: "zz what to do about Cat's.", opens: true };
/** Withdrawn: there is nothing to enter, though the card is still in the list below. */
const DAN: ScoresNotTaken = { playerId: "dan", name: "zz-Dan", lines: ["zz line of Dan's."], tail: "zz what to do about Dan's.", opens: false };

let screen: Awaited<ReturnType<typeof pressable>>;
let opened: string[];
const shows = (about: ScoresNotTaken[], opens: string[]) => screen.show(<ScoresNotTakenNotice stageId="zz-r1" about={about} opens={opens} onOpen={(id) => opened.push(id)} />);
const openers = () => screen.box.all().filter((n) => n.nodeName === "BUTTON" && n.textContent.startsWith("Open ")).map((n) => n.textContent);
const answered = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));

beforeEach(async () => {
  club.asked = [];
  club.says = { ok: true };
  opened = [];
  screen = await pressable(<i />);
});
afterEach(() => screen.close());

describe("what is on the screen", () => {
  it("every line and what is to be done, each once, for each player", () => {
    shows([BEA, CAT, DAN], ["bea", "cat", "dan"]);
    for (const said of [...BEA.lines, BEA.tail, ...CAT.lines, CAT.tail, ...DAN.lines, DAN.tail]) expect(screen.text().split(said), said).toHaveLength(2);
  });

  it("a press to open a card only where there is something to enter and the card is on the page", () => {
    shows([BEA, CAT, DAN], ["bea", "dan"]);
    expect(openers()).toEqual(["Open zz-Bea's card"]);
    screen.press(screen.button("Open zz-Bea's card"));
    expect(opened).toEqual(["bea"]);
  });

  it("nothing at all where there is nothing to read", () => {
    shows([], ["bea"]);
    expect(screen.box.childNodes).toHaveLength(0);
  });
});

describe("Got it", () => {
  it("says which lines were on the screen, every player's, so one that came in since is not put away", async () => {
    shows([BEA, CAT], ["bea", "cat"]);
    screen.press(screen.button("Got it"));
    await answered();
    expect(club.asked).toEqual([["zz-r1", [...BEA.lines, ...CAT.lines]]]);
  });

  it("refused, it says so and the lines stay", async () => {
    club.says = { ok: false, error: "zz more came in." };
    shows([BEA], ["bea"]);
    screen.press(screen.button("Got it"));
    await answered();
    expect(screen.text()).toContain("zz more came in.");
    for (const line of BEA.lines) expect(screen.text()).toContain(line);
  });
});
