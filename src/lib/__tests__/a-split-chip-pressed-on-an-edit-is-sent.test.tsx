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
  gamesWait: false, netSkinsWait: [],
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
async function editTheLine(view: MoneyView = VIEW) {
  const drawn = await pressable(<MoneyClient view={view} roundWaits={false} />);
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

/*
 * WHO PAID WHAT, AND THE ROUND (the Golf Product Lead, "Two tee sentences, 23 Dec", 2). The amount, who paid and the split are one
 * fact, and who paid what is part of it: sent without it, the club reads an amount or a payer as "the named payer covered it all" and
 * drops the payments, a money record changed by nobody's choice. So the payments travel with ANY money part of an edit (a), with what
 * was seen (`saw`), and with none of a description alone. A round chosen decides who shares the line and redraws the split in front
 * of the person, so it marks the split as typed (b): what they save is the split they can see.
 */
const TWO_PAID: ExpenseRow = {
  ...LINE,
  id: "x2",
  description: "zz-split clubhouse dinner",
  amountCents: 6000,
  category: "food",
  payers: [
    { playerId: "p0", name: FIELD[0].name, amountCents: 3000 },
    { playerId: "p1", name: FIELD[1].name, amountCents: 3000 },
  ],
};
const ROUND_ONE = { stageId: "s1", label: "Round 1", groupName: "Group 2", groupPlayerIds: ["p0", "p1"] };
/** Types into a box of the form, as a person's typing reaches React: the box's own change. */
async function typeInto(s: NonNullable<typeof screen>, id: string, value: string) {
  const box = s.find(`the box ${id}`, (n) => n.getAttribute("id") === id);
  box.value = value;
  s.fire(box, "onChange", { target: box });
  await settled();
}
const paymentsSent = (press: Record<string, unknown>) =>
  (press.payers as { playerId: string; amountCents: number }[] | undefined)
    ?.map((p): [string, number] => [p.playerId, p.amountCents])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

describe("Money: who paid what travels with the money, and a round chosen sends the split it drew", () => {
  it("M-P1 an amount typed on a line two people paid for: the press keeps both payments", async () => {
    const s = await editTheLine({ ...VIEW, expenses: [TWO_PAID] });
    await typeInto(s, "exp-amount", "60");
    const press = await saveChanges(s);
    expect(press.amountCents, "STAGING: the amount typed was not the one sent").toBe(6000);
    expect(
      paymentsSent(press),
      "the amount went without who paid what: the club reads it as the named payer covering all $60, and the $30 the other paid is dropped",
    ).toEqual([
      ["p0", 3000],
      ["p1", 3000],
    ]);
    expect((press.saw as Record<string, unknown> | undefined)?.payers, "the payments went without what was seen of them, so another screen's newer payments would be gone over").toEqual([
      { playerId: "p0", amountCents: 3000 },
      { playerId: "p1", amountCents: 3000 },
    ]);
  });

  it("M-P2 a description alone on that line: the press carries none of the money and no payments", async () => {
    const s = await editTheLine({ ...VIEW, expenses: [TWO_PAID] });
    await typeInto(s, "exp-what", "zz-split clubhouse dinner, Saturday");
    const press = await saveChanges(s);
    expect(press.description, "STAGING: the description typed was not the one sent").toBe("zz-split clubhouse dinner, Saturday");
    expect(
      { amountCents: press.amountCents, paidBy: press.paidBy, payers: press.payers, shares: press.shares },
      "a press of the description alone sent money nobody touched",
    ).toEqual({ amountCents: undefined, paidBy: undefined, payers: undefined, shares: undefined });
  });

  it("M-R1 a round chosen on an edit redraws the split to that round's group: the press carries the round and that split", async () => {
    const s = await editTheLine({ ...VIEW, rounds: [ROUND_ONE] });
    await typeInto(s, "exp-round", "s1");
    const press = await saveChanges(s);
    expect(press.stageId, "STAGING: the round chosen was not the one sent").toBe("s1");
    expect(
      splitSent(press),
      "Round 1 was chosen and the split on the screen became its group of two, but Save changes sent no split: the line stays split three ways",
    ).toEqual(["p0", "p1"]);
  });
});
