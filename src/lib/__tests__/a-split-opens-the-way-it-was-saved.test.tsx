import { afterEach, describe, expect, it, vi } from "vitest";

/** Every expense edit the screen sent, and what the club answers the next one with (null: saved). */
const club = vi.hoisted(() => ({
  sent: [] as [string, Record<string, unknown>][],
  refusal: null as { ok: false; error: string; changed: Record<string, unknown> } | null,
}));
vi.mock("@/app/actions/expenses", () => {
  const done = async () => ({ ok: true });
  const updateExpense = async (id: string, input: Record<string, unknown>) => {
    club.sent.push([id, input]);
    const refusal = club.refusal;
    club.refusal = null;
    return refusal ?? { ok: true, id };
  };
  return { addExpense: done, updateExpense, removeExpense: done, recordSettlement: done, removeSettlement: done };
});
vi.mock("@/app/actions/contests", () => ({ requestContestEntry: async () => ({ ok: true }) }));
vi.mock("@/app/actions/side-games", () => ({ requestSideGameEntry: async () => ({ ok: true }) }));
vi.mock("@/app/actions/skins", () => ({ requestSkinsEntry: async () => ({ ok: true }) }));

import { CurrencyProvider } from "@/components/CurrencyProvider";
import { MoneyClient } from "@/components/MoneyClient";
import type { ExpenseRow, MoneyView } from "@/lib/services/expenses";
import { act, pressable, type Pressable } from "./pressable";

/**
 * A BILL OPENS THE WAY IT WAS SPLIT (24 Dec 2026).
 *
 * A bill split by percent was saved as typed and opened as shares: 50.4% and 49.6% came back as "5040" and "4960" shares. Somebody
 * added then was 1 share of 10,001, all but free, and somebody taken out left the rest dividing the whole bill with nothing said.
 * So: each of the four ways opens as itself, with what was typed in the boxes, and a bill opened and saved as it is sends no split.
 *
 * Drawn with the real component in the least document React draws into (`pressable`). A box's change is given to the form's own
 * listener first, as the browser does, because that listener is what marks the split as touched.
 */
const FIELD = [
  { id: "p0", name: "Ffion Arkwright-Delacroix" },
  { id: "p1", name: "Tomás Ó Briain" },
  { id: "p2", name: "Kiri Waititi-Moss" },
];
/** One person's part as the club stores it: who, their weight, and an exact amount where the bill was split by amounts. */
type Part = [playerId: string, weight: number, exactCents: number | null];
const lineOf = (parts: readonly Part[]): ExpenseRow => ({
  id: "x1",
  description: "zz-reopen dinner",
  amountCents: 6000,
  category: "food",
  stageId: "",
  spentOn: "",
  paidBy: "p0",
  paidByName: FIELD[0].name,
  payers: [],
  createdBy: "zz-reopen secretary",
  canEdit: true,
  shares: parts.map(([playerId, weight, exactCents]) => ({
    playerId,
    name: FIELD.find((p) => p.id === playerId)?.name ?? "",
    weight,
    exactCents,
    cents: 0,
  })),
  unknownPayer: false,
});
const viewOf = (parts: readonly Part[]): MoneyView => ({
  playerId: "",
  netCents: 0,
  expensesCents: 0,
  gamesCents: 0,
  paidInCents: 0,
  settledCents: 0,
  expenses: [lineOf(parts)],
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
});

type Screen = Awaited<ReturnType<typeof pressable>>;
let screen: Screen | null = null;
afterEach(() => {
  screen?.close();
  screen = null;
  club.sent.length = 0;
  club.refusal = null;
});

const settled = () => act(async () => void (await new Promise<void>((r) => setTimeout(r, 0))));
/** The bill open in the form, as Edit opens it. */
async function open(parts: readonly Part[], locale = "en-US"): Promise<Screen> {
  const drawn = await pressable(
    <CurrencyProvider currency="USD" locale={locale}>
      <MoneyClient view={viewOf(parts)} roundWaits={false} />
    </CurrencyProvider>,
  );
  screen = drawn;
  drawn.press(drawn.button(/^\s*Edit\s*$/));
  await settled();
  return drawn;
}
/** The way of splitting chosen on the screen, in its own words, or null when the screen does not ask. */
const wayShown = (s: Screen): string | null => {
  const chosen = s.box.all().filter((n) => n.props.name === "splitMode" && n.props.checked === true);
  expect(chosen.length, "more than one way of splitting is chosen").toBeLessThan(2);
  return chosen[0]?.parentNode?.textContent.trim() ?? null;
};
const BOX = /^(Shares|Percent|Amount) for (.+)$/;
/** What each person's box holds, in the order they are drawn: `["Percent", "p0", "50.4"]`. */
const boxes = (s: Screen) =>
  s.box.all().flatMap((n): [string, string, string][] => {
    const m = BOX.exec(n.getAttribute("aria-label") ?? "");
    return m ? [[m[1], FIELD.find((p) => p.name === m[2])?.id ?? m[2], String(n.props.value)]] : [];
  });
const saveButton = (s: Screen): Pressable => s.button("Save changes");
async function typeFor(s: Screen, kind: "Shares" | "Percent" | "Amount", playerId: string, value: string) {
  const name = `${kind} for ${FIELD.find((p) => p.id === playerId)?.name}`;
  const box = s.find(name, (n) => n.getAttribute("aria-label") === name);
  box.value = value;
  s.fire(s.find("the form", (n) => typeof n.props.onChangeCapture === "function"), "onChangeCapture", { target: box });
  s.fire(box, "onChange", { target: box });
  await settled();
}
async function pressChip(s: Screen, playerId: string) {
  s.press(s.button(FIELD.find((p) => p.id === playerId)?.name ?? ""));
  await settled();
}
/** Save changes, and the one press it sent. */
async function saved(s: Screen): Promise<Record<string, unknown>> {
  s.press(saveButton(s));
  await settled();
  expect(club.sent, "Save changes sent nothing, or more than one press").toHaveLength(1);
  return club.sent[0][1];
}
/** The split a press carried, in the club's own shape, or undefined when it carried none. */
const splitSent = (press: Record<string, unknown>): Part[] | undefined =>
  (press.shares as { playerId: string; weight: number; amountCents?: number }[] | undefined)?.map(
    (x): Part => [x.playerId, x.weight, x.amountCents ?? null],
  );

const EVEN: Part[] = [["p0", 1, null], ["p1", 1, null], ["p2", 1, null]];
const SHARES: Part[] = [["p0", 2, null], ["p1", 2, null], ["p2", 1, null]];
const EXACT: Part[] = [["p0", 1, 1000], ["p1", 1, 2000], ["p2", 1, 3000]];
const PERCENT: Part[] = [["p0", 5040, null], ["p1", 4960, null], ["p2", 0, null]];
/** Before 22 Dec 2026 a percentage was stored whole: 60% and 40% are 60 and 40, which is also what 60 and 40 shares are. */
const OLD_PERCENT: Part[] = [["p0", 60, null], ["p1", 40, null], ["p2", 0, null]];

const WAYS: [way: string, parts: Part[], said: string, held: [string, string, string][]][] = [
  ["split evenly", EVEN, "Evenly", []],
  ["split by shares", SHARES, "By shares", [["Shares", "p0", "2"], ["Shares", "p1", "2"], ["Shares", "p2", "1"]]],
  ["split by exact amounts", EXACT, "Exact amounts", [["Amount", "p0", "10.00"], ["Amount", "p1", "20.00"], ["Amount", "p2", "30.00"]]],
  ["split by percent", PERCENT, "By percent", [["Percent", "p0", "50.4"], ["Percent", "p1", "49.6"], ["Percent", "p2", "0"]]],
  ["split by whole percents before 22 Dec, which nothing tells from shares,", OLD_PERCENT, "By shares", [["Shares", "p0", "60"], ["Shares", "p1", "40"], ["Shares", "p2", "0"]]],
];

describe("Money: a bill opens the way it was split", () => {
  it.each(WAYS)("a bill %s opens that way, with what was typed, and can be saved", async (_way, parts, said, held) => {
    const s = await open(parts);
    expect(wayShown(s)).toBe(said);
    expect(boxes(s)).toEqual(held);
    expect(saveButton(s).props.disabled, "a bill as it was saved cannot be saved").toBe(false);
  });

  it("and the percentages are written in the member's own number style", async () => {
    const s = await open(PERCENT, "de-DE");
    expect(wayShown(s)).toBe("By percent");
    expect(boxes(s).map(([, , holds]) => holds)).toEqual(["50,4", "49,6", "0"]);
    expect(saveButton(s).props.disabled, "50,4 and 49,6 do not come to 100%").toBe(false);
  });

  it.each(WAYS)("a bill %s, opened and saved as it is, sends none of the money", async (_way, parts) => {
    const press = await saved(await open(parts));
    expect({ amountCents: press.amountCents, paidBy: press.paidBy, payers: press.payers, shares: press.shares }).toEqual({
      amountCents: undefined, paidBy: undefined, payers: undefined, shares: undefined,
    });
    expect((press.saw as { shares?: unknown }).shares, "what was seen of the split is not what the club holds").toEqual(
      parts.map(([playerId, weight, amountCents]) => ({ playerId, weight, amountCents })),
    );
  });

  it.each(WAYS)("a bill %s, with somebody taken off and put straight back, sends the same split", async (_way, parts) => {
    const s = await open(parts);
    await pressChip(s, "p2");
    await pressChip(s, "p2");
    expect(splitSent(await saved(s))).toEqual(parts);
  });
});

describe("Money: the people of a bill split by percent are changed", () => {
  it("somebody added has an empty box, is charged nothing until it is typed, and the others keep their percentages", async () => {
    const s = await open([["p0", 5040, null], ["p1", 4960, null]]);
    await pressChip(s, "p2");
    expect(boxes(s)).toEqual([["Percent", "p0", "50.4"], ["Percent", "p1", "49.6"], ["Percent", "p2", ""]]);
    await typeFor(s, "Percent", "p1", "29.6");
    expect(s.text(), "20% belongs to nobody and nothing says so").toContain("20% still to allocate");
    expect(saveButton(s).props.disabled, "a split of 80% could be saved").toBe(true);
    await typeFor(s, "Percent", "p2", "20");
    expect(splitSent(await saved(s))).toEqual([["p0", 5040, null], ["p1", 2960, null], ["p2", 2000, null]]);
  });

  it("somebody taken out leaves their part to be given, said in words, and Save waits for it", async () => {
    const s = await open([["p0", 5000, null], ["p1", 3000, null], ["p2", 2000, null]]);
    await pressChip(s, "p2");
    expect(s.text(), "the 20% taken out was shared among the rest with nothing said").toContain("20% still to allocate");
    expect(saveButton(s).props.disabled, "a split of 80% could be saved").toBe(true);
    await typeFor(s, "Percent", "p1", "50");
    expect(splitSent(await saved(s))).toEqual([["p0", 5000, null], ["p1", 5000, null]]);
  });

  it("with one person left the box is still there, so the screen says why Save waits", async () => {
    const s = await open([["p0", 5000, null], ["p1", 3000, null], ["p2", 2000, null]]);
    await pressChip(s, "p1");
    await pressChip(s, "p2");
    expect(boxes(s), "Save is off and there is no box to put right").toEqual([["Percent", "p0", "50"]]);
    expect(s.text()).toContain("50% still to allocate");
    await typeFor(s, "Percent", "p0", "100");
    expect(splitSent(await saved(s))).toEqual([["p0", 10000, null]]);
  });

  it("CONTROL: a bill for one person that is not split by percent is not asked how it divides", async () => {
    const s = await open([["p0", 1, null]]);
    expect(wayShown(s)).toBeNull();
    expect(saveButton(s).props.disabled).toBe(false);
  });
});

it("a split by percent another screen saved meanwhile is shown by percent after the refusal", async () => {
  const s = await open(EVEN);
  club.refusal = {
    ok: false,
    error: "zz-refused",
    changed: {
      amountCents: 6000,
      paidBy: "p0",
      shares: [{ playerId: "p0", weight: 7000, amountCents: null }, { playerId: "p1", weight: 3000, amountCents: null }],
      payers: [],
    },
  };
  const amount = s.find("the amount", (n) => n.getAttribute("id") === "exp-amount");
  amount.value = "80";
  s.fire(amount, "onChange", { target: amount });
  await settled();
  s.press(saveButton(s));
  await settled();
  expect(s.text(), "STAGING: the press was not refused").toContain("zz-refused");
  expect(wayShown(s)).toBe("By percent");
  expect(boxes(s)).toEqual([["Percent", "p0", "70"], ["Percent", "p1", "30"]]);
});
