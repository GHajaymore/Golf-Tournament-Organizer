import { afterEach, describe, expect, it, vi } from "vitest";

/** Every expense edit the screen sent, in order: the line's id and the press. */
const club = vi.hoisted(() => ({ sent: [] as [string, Record<string, unknown>][] }));
vi.mock("@/app/actions/expenses", () => {
  const done = async () => ({ ok: true });
  const updateExpense = async (id: string, input: Record<string, unknown>) => {
    club.sent.push([id, input]);
    return { ok: true, id };
  };
  return { addExpense: done, updateExpense, removeExpense: done, recordSettlement: done, removeSettlement: done };
});
vi.mock("@/app/actions/contests", () => ({ requestContestEntry: async () => ({ ok: true }) }));
vi.mock("@/app/actions/side-games", () => ({ requestSideGameEntry: async () => ({ ok: true }) }));
vi.mock("@/app/actions/skins", () => ({ requestSkinsEntry: async () => ({ ok: true }) }));

import { MoneyClient } from "@/components/MoneyClient";
import type { ExpenseRow, MoneyView } from "@/lib/services/expenses";
import { act, pressable, type Pressable } from "./pressable";

/**
 * A PERSON TAKEN OFF A SPLIT WITH THEIR CHIP IS SENT (D19-UNTOUCHED-BOX; the Principal Engineer's second read of the fix, 23 Dec
 * 2026, item A; the Golf Product Lead's ruling of 22 Dec 2026, rule 1: only what this person changed travels, and what they
 * changed DOES travel). Hard case written by the Test Engineer, not the builder.
 *
 * Money's editor sends the amount, who paid and the split on an edit only when one of them was changed in the form, and it is told
 * so by the form's CHANGE events. The people of a split are chips (`PersonChip`), and a chip is a button: pressing one fires no
 * change event. So: Edit a line shared by three, press one chip off, Save changes. The press must carry the split of the other two.
 * RED on d4deaf4b6: the press carries no split at all, the door finds nothing to write and answers yes, and the form closes, so the
 * line is still split three ways and nothing says so.
 *
 * The CONTROL is green on d4deaf4b6 and stays green: a press of the description alone carries no split (rule 1), so the row above
 * is red for the chip and not for a reader that can never see a split.
 *
 * Drawn with the real component in the least document React draws into (`pressable`); a press runs the handler React holds.
 */
const FIELD = [
  { id: "p0", name: "Ffion Arkwright-Delacroix" },
  { id: "p1", name: "Tomás Ó Briain" },
  { id: "p2", name: "Kiri Waititi-Moss" },
];
const LINE: ExpenseRow = {
  id: "x1",
  description: "zz-split buggy hire",
  amountCents: 6000,
  category: "cart",
  stageId: "",
  spentOn: "",
  paidBy: "p0",
  paidByName: FIELD[0].name,
  payers: [],
  createdBy: "zz-split secretary",
  canEdit: true,
  shares: FIELD.map((p) => ({ playerId: p.id, name: p.name, weight: 1, exactCents: null, cents: 2000 })),
  unknownPayer: false,
};
const VIEW: MoneyView = {
  playerId: "",
  netCents: 0,
  expensesCents: 0,
  gamesCents: 0,
  paidInCents: 0,
  settledCents: 0,
  expenses: [LINE],
  settlements: [],
  standing: [],
  transfers: [],
  field: FIELD,
  rounds: [],
  contests: [],
  waitingContests: [],
  gamesWait: false,
  sideGames: [],
  gameLines: [],
  used: true,
  canAddExpense: true,
  runsIt: true,
};

let screen: Awaited<ReturnType<typeof pressable>> | null = null;
afterEach(() => {
  screen?.close();
  screen = null;
  club.sent.length = 0;
});

const settled = () => act(async () => void (await new Promise<void>((r) => setTimeout(r, 0))));
/** The line open in the form that made it, as the secretary's Edit opens it. */
async function editTheLine() {
  const drawn = await pressable(<MoneyClient view={VIEW} />);
  screen = drawn;
  drawn.press(drawn.button(/^\s*Edit\s*$/));
  await settled();
  return drawn;
}
const chipOf = (s: NonNullable<typeof screen>, name: string): Pressable => s.button(name);
/** Save changes, and the press it sent. */
async function saveChanges(s: NonNullable<typeof screen>) {
  s.press(s.button("Save changes"));
  await settled();
  expect(club.sent, "Save changes sent nothing, or more than one press").toHaveLength(1);
  return club.sent[0][1];
}
const splitSent = (press: Record<string, unknown>) =>
  (press.shares as { playerId: string }[] | undefined)?.map((s) => s.playerId).sort();

describe("Money: a person taken off a split with their chip is sent with Save changes", () => {
  it("A: Edit a line shared by three, press one chip off, Save changes: the press carries the split of the other two", async () => {
    const s = await editTheLine();
    const chip = chipOf(s, FIELD[2].name);
    expect(chip.getAttribute("aria-pressed"), "STAGING: the editor does not show who shares the line").toBe("true");
    s.press(chip);
    await settled();
    expect(chipOf(s, FIELD[2].name).getAttribute("aria-pressed"), "STAGING: the press did not take them off the split on the screen").toBe("false");
    const press = await saveChanges(s);
    expect(club.sent[0][0], "the press went to another line").toBe(LINE.id);
    expect(
      splitSent(press),
      `${FIELD[2].name} was taken off the split, but Save changes sent no split: the door finds nothing to write, answers yes, and the line is still split three ways`,
    ).toEqual(["p0", "p1"]);
  });

  it("CONTROL: an edit of the description alone carries no split (rule 1)", async () => {
    const s = await editTheLine();
    const what = s.find("the description box", (n) => n.getAttribute("id") === "exp-what");
    what.value = "zz-split buggy hire, both days";
    s.fire(what, "onChange", { target: what });
    await settled();
    const press = await saveChanges(s);
    expect(press.description, "STAGING: the description typed was not the one sent").toBe("zz-split buggy hire, both days");
    expect(splitSent(press), "a press of the description alone sent the split nobody touched").toBeUndefined();
  });
});
