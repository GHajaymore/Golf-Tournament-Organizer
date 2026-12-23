import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What the club holds for each entry, every press the row sent, and every refusal it answered. */
type Kind = "9" | "18";
type Held = { handicap: number; handicapType: Kind };
type IndexPress = { index: number; kind?: Kind; expectedFrom: number; expectedKind: Kind; alsoMember: boolean; reason: string };
const club = vi.hoisted(() => ({
  held: new Map<string, Held>(),
  names: new Map<string, string>(),
  sent: [] as { playerId: string; press: IndexPress }[],
  refused: [] as string[],
  /** Another organizer's save that lands between the club's read of the entry and its write (the door's second refusal). */
  atTheWrite: null as Held | null,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/registration",
  redirect: vi.fn(),
  notFound: vi.fn(),
}));
// A RoomLink is a next/link, whose prefetch asks the browser's `self` for idle time: there is none in this test's page.
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => <a href={href} {...rest}>{children as never}</a> }));
vi.mock("@/components/scope-lock-focus", async (original) => ({ ...(await original<typeof import("@/components/scope-lock-focus")>()), focusScopeLockBanner: () => {} }));
// It measures the page, and this one is not laid out.
vi.mock("@/lib/bring-into-view", async (original) => ({ ...(await original<typeof import("@/lib/bring-into-view")>()), bringIntoView: () => {} }));
/**
 * `setPlayerIndex` as the ruling says it answers (Two more, 23 Dec, section 2), in the door's own words: a press whose figure or kind
 * seen is not what the club holds is refused in its `meanwhile` sentence (kept word for word, the kind said as `12.4 (9)`), unless the
 * club already holds the very figure and kind sent (rule 4); a save landed between the read and the write is refused in the line-268
 * sentence, which names no figure. Either refusal hands back `changed` (the figure AND the kind held, N6), and the test then draws the
 * page again from what the club holds, as the revalidation does: the screen is held to the ruling whichever of the two the Principal
 * Engineer has the door give (U5h, `an-entry-index-refusal-redraws-its-row.audit.test.ts`, holds the door to one of them).
 */
vi.mock("@/app/actions/player-index", async () => {
  const { indexChangedMeanwhile } = await import("@/lib/domain/seen-figure");
  const { indexLabel } = await import("@/lib/domain/handicap-label");
  const now = (playerId: string): Held => ({ ...club.held.get(playerId)! });
  const setPlayerIndex = async (playerId: string, input: IndexPress) => {
    club.sent.push({ playerId, press: { ...input } });
    const name = club.names.get(playerId) ?? "";
    const held = now(playerId);
    const kind: Kind = input.kind === "9" || input.kind === "18" ? input.kind : held.handicapType;
    if (Number(input.expectedFrom) !== held.handicap || input.expectedKind !== held.handicapType) {
      if (input.index === held.handicap && kind === held.handicapType) return { ok: true };
      const error = indexChangedMeanwhile(name, indexLabel({ ...held, handicapSource: "manual" }));
      club.refused.push(error);
      return { ok: false, error, changed: now(playerId) };
    }
    if (club.atTheWrite) {
      club.held.set(playerId, club.atTheWrite);
      club.atTheWrite = null;
      const error = `${name}'s index was changed meanwhile. Look again before saving.`;
      club.refused.push(error);
      return { ok: false, error, changed: now(playerId) };
    }
    club.held.set(playerId, { handicap: input.index, handicapType: kind });
    return { ok: true, said: "Saved." };
  };
  const own: Record<string, unknown> = { setPlayerIndex, indexChangeFacts: async () => ({ ok: false }) };
  return new Proxy(own, { get: (t, key) => (typeof key === "string" && key in t ? t[key] : typeof key === "string" && key !== "then" ? async () => ({ ok: true }) : undefined) });
});
// Every other server action the Entries screen holds stands in as a no-op, as in `render.test.tsx`.
function actionModule() {
  return new Proxy({}, { get: (_t, key) => (typeof key === "string" && key !== "then" ? async () => ({ ok: true }) : undefined) }) as Record<string, unknown>;
}
vi.mock("@/app/actions/tournament", actionModule);
vi.mock("@/app/actions/roster", actionModule);
vi.mock("@/app/actions/messaging", actionModule);
vi.mock("@/app/actions/event", actionModule);
vi.mock("@/app/actions/courses", actionModule);
vi.mock("@/app/actions/report-settings", actionModule);
vi.mock("@/app/actions/player-link", actionModule);
vi.mock("@/app/actions/player-link-slips", actionModule);
vi.mock("@/app/actions/series", actionModule);
vi.mock("@/app/actions/teams", actionModule);
vi.mock("@/app/actions/organization", actionModule);
vi.mock("@/app/actions/stages", actionModule);
vi.mock("@/app/actions/register", actionModule);
vi.mock("@/app/actions/first-place", actionModule);

import { RegistrationClient } from "@/components/RegistrationClient";
import { act, createElement, pressable, type Pressable } from "./pressable";
import { OPEN_DOORS } from "./field-doors";
import { indexChangedMeanwhile } from "@/lib/domain/seen-figure";

/**
 * THE ENTRIES ROW SHOWS WHAT THE CLUB HOLDS, FIGURE AND KIND, AFTER EVERY REFUSAL OF ITS INDEX (D19-UNTOUCHED-BOX; the Golf Product
 * Lead's ruling "Two more, 23 Dec", section 2). Hard cases written by the Test Engineer, not the builder.
 *
 * The secretary (A) has Entries open; the row reads 18h 12.4. Another organizer (B) changes the entry on another screen.
 *
 *   U5e   B makes it a nine-hole 12.4; A types 9.8 and leaves: the row says the refusal, the kind control's value is "9" and the box
 *         shows 12.4. Today the box goes on showing 9.8: it is keyed on the figure, and the figure did not move. U5e-w the same where
 *         B's save lands between the club's read and its write (the door's second refusal, which names no figure).
 *   U5f   A types 9.8 again, over the nine-hole 12.4 now shown: stored as a nine-hole 9.8, and no second refusal. The press travels with
 *         the figure and the kind held (N6); today it would send the kind first drawn and be refused for ever, until a reload.
 *   U5g   B stores an eighteen-hole 10.1; A chooses 9h over the 12.4 shown: refused, the control back at "18" and the box 10.1; chosen
 *         again, over the 10.1 now shown: stored as a nine-hole 10.1.
 *
 * THE WORDS. The row says the door's own sentence, `${name}: ` before it. `setPlayerIndex` keeps its `meanwhile` sentence word for
 * word (it says the kind as `12.4 (9)`), so no row here pins "9-hole index" in it; no sentence may say `18h` or `9h` (those are the
 * control's abbreviations, read aloud as "eighteen aitch"). THE CONTROL is asserted by its VALUE ("9" / "18"), the option a browser
 * shows chosen, never by its text.
 *
 * Expected on 0fea44f2b (NOT RUN here; the desktop runs no tests): U5e and U5e-w red on the box (9.8 still in it); U5f and U5g green,
 * controls of the next press and of the kind control, which their planted faults turn red.
 */

const A_ROW = "zz-p1";
const OTHER_ROW = "zz-p2";
const NAME = "zz-Wenna Polkinghorne";
const OTHER = "zz-Kerensa Tregear";
const EVENT = {
  name: "zz-Club Championship", capacity: 32, status: "draft", regDeadline: "", regOpens: "", today: "2026-06-01",
  registrationOverride: null, inviteMessage: "", organizationName: "zz-Club",
  dates: "", course: "", city: "", registrationOpen: false, registrationApproval: "auto",
  requirePhone: false, registrationToken: "",
};
const row = (id: string) => {
  const held = club.held.get(id)!;
  return { id, name: club.names.get(id)!, handicap: held.handicap, handicapType: held.handicapType, handicapSource: "manual", seed: 1, email: `${id}@example.invalid`, phone: "" };
};
/** Entries as the club holds it now. */
const page = () => (
  <RegistrationClient teesDoor={null} doors={OPEN_DOORS} confirmed={[row(A_ROW), row(OTHER_ROW)]} waitlist={[]} pendingEntries={[]} locked={false} isAdmin roster={[]} event={EVENT} />
);

let screen: Awaited<ReturnType<typeof pressable>>;
const aMoment = () => new Promise<void>((r) => void setTimeout(r, 0));
const settled = () => act(aMoment);

/*
 * A <SELECT> SHOWS THE OPTION CHOSEN IN IT, AS A BROWSER'S DOES. The fake document keeps no list of options (`pressable.ts`), so React
 * could choose nothing and every control would read as nothing. Here a select's options are its <option> children, an option's value is
 * its `value`, choosing one un-chooses the others, and the select's value is the one chosen: a controlled select is put back by React
 * on its next draw, an uncontrolled one keeps what was last chosen, exactly as on a phone.
 */
const optionsOf = (n: Pressable | null): Pressable[] => (n ? n.children.filter((c) => c.nodeName === "OPTION") : []);
const isChosen = (o: Pressable): boolean => (o as unknown as { selected: unknown }).selected === true;
const setChosen = (o: Pressable, v: boolean) => void ((o as unknown as { selected: boolean }).selected = v);
const chosenIn = (sel: Pressable): string | null => optionsOf(sel).find(isChosen)?.getAttribute("value") ?? null;
function selectsShowTheirChoice(s: typeof screen) {
  const doc = s.box.ownerDocument as unknown as { createElement: (name: string) => Pressable };
  const made = doc.createElement.bind(doc);
  doc.createElement = (name: string) => {
    const n = made(name);
    if (n.nodeName === "OPTION") {
      let chosen = false;
      Object.defineProperty(n, "value", { configurable: true, get: () => n.getAttribute("value") ?? n.textContent, set: (v: unknown) => n.setAttribute("value", v) });
      Object.defineProperty(n, "selected", {
        configurable: true,
        get: () => chosen,
        set: (v: unknown) => {
          if (v) for (const o of optionsOf(n.parentNode)) if (o !== n) setChosen(o, false);
          chosen = !!v;
        },
      });
    }
    if (n.nodeName === "SELECT") {
      Object.defineProperty(n, "options", { configurable: true, get: () => optionsOf(n) });
      Object.defineProperty(n, "value", {
        configurable: true,
        get: () => chosenIn(n) ?? "",
        set: (v: unknown) => {
          for (const o of optionsOf(n)) if (o.getAttribute("value") === String(v)) setChosen(o, true);
        },
      });
    }
    return n;
  };
}

const indexBox = () => screen.find(`Handicap for ${NAME}`, (n) => n.nodeName === "INPUT" && n.getAttribute("aria-label") === `Handicap for ${NAME}`);
const kindControl = (name = NAME) =>
  screen.find(`the kind control of ${name}`, (n) => n.nodeName === "SELECT" && n.getAttribute("aria-label") === `Handicap index for ${name} — 9-hole or 18-hole`);

/** The keyboard goes into the box, and whatever it does when it is entered has been done. */
const enter = async (el: Pressable) => {
  el.ownerDocument.activeElement = el;
  await act(async () => (el.props.onFocus as ((e: unknown) => void) | undefined)?.({ target: el, currentTarget: el }));
};
/** Typed, as a keyboard types: the figure is in the box, and the box has been told. */
const typeInto = async (el: Pressable, value: string) => {
  el.value = value;
  await act(async () => {
    (el.props.onInput as ((e: unknown) => void) | undefined)?.({ target: el, currentTarget: el });
    (el.props.onChange as ((e: unknown) => void) | undefined)?.({ target: el, currentTarget: el });
  });
};
/** The keyboard leaves the box with whatever is in it, and the press it starts has its answer. */
const leave = async (el: Pressable) => {
  el.ownerDocument.activeElement = null;
  await act(async () => {
    (el.props.onBlur as (e: unknown) => void)({ target: el, currentTarget: el });
    await aMoment();
  });
  await settled();
};
/** An option chosen in the control, as a finger chooses one: the browser shows it chosen, then the control hears of it. */
const choose = async (el: Pressable, kind: Kind) => {
  await enter(el);
  el.value = kind;
  await act(async () => {
    (el.props.onChange as (e: unknown) => void)({ target: el, currentTarget: el });
    await aMoment();
  });
  await settled();
};
/** The page drawn again from what the club holds (the revalidation after a press). */
const theClubRedraws = async () => {
  screen.show(page());
  await settled();
};
/** Another organizer's change, on another screen: the club holds it, and this page has not been drawn again. */
const elsewhere = (held: Held) => void club.held.set(A_ROW, held);
const pressesOf = () => club.sent.filter((s) => s.playerId === A_ROW).map((s) => s.press);
const theRowSays = (words: string) => screen.text().includes(`${NAME}: ${words}`);

beforeEach(async () => {
  club.held.clear();
  club.names.clear();
  club.sent.length = 0;
  club.refused.length = 0;
  club.atTheWrite = null;
  club.held.set(A_ROW, { handicap: 12.4, handicapType: "18" });
  club.held.set(OTHER_ROW, { handicap: 14.2, handicapType: "9" });
  club.names.set(A_ROW, NAME);
  club.names.set(OTHER_ROW, OTHER);
  // The sign-up link is read from the page's own address.
  vi.stubGlobal("location", { origin: "https://zz-club.invalid", href: "https://zz-club.invalid/registration" });
  screen = await pressable(createElement("div"));
  selectsShowTheirChoice(screen);
  await theClubRedraws();
  // The harness reads what a browser shows, or every row below proves nothing.
  expect(chosenIn(kindControl()), "HARNESS: an eighteen-hole entry's control does not read 18").toBe("18");
  expect(chosenIn(kindControl(OTHER)), "HARNESS: a nine-hole entry's control does not read 9, so the control is not being read at all").toBe("9");
  expect(indexBox().value, "HARNESS: the box does not show the figure the row was drawn with").toBe("12.4");
});
afterEach(() => {
  screen.close();
  vi.unstubAllGlobals();
});

/** U5e's steps, for the rows that go on from where it leaves the row. */
async function nineTypedOverANineHoleEntryNobodyShowed(atTheWrite: boolean) {
  if (atTheWrite) club.atTheWrite = { handicap: 12.4, handicapType: "9" };
  else elsewhere({ handicap: 12.4, handicapType: "9" });
  const box = indexBox();
  await enter(box);
  await typeInto(box, "9.8");
  await leave(box);
  await theClubRedraws();
}

describe("the Entries row after a refusal of its index shows the figure and the kind the club holds (Two more, 2)", () => {
  it("U5e B made it a nine-hole 12.4; A, whose row shows 18h 12.4, types 9.8 and leaves: refused, the row says so, the control reads 9 and the box 12.4", async () => {
    await nineTypedOverANineHoleEntryNobodyShowed(false);
    expect(pressesOf(), "CONTROL: the 9.8 typed was never sent, so this proves nothing").toHaveLength(1);
    expect(club.held.get(A_ROW), "the 9.8 was stored over the nine-hole 12.4 nobody showed the secretary").toEqual({ handicap: 12.4, handicapType: "9" });
    const said = indexChangedMeanwhile(NAME, "12.4 (9)");
    expect(club.refused, "CONTROL: the club did not refuse the press as the ruling has it").toEqual([said]);
    expect(theRowSays(said), "the row does not say the door's refusal").toBe(true);
    expect(said, "a sentence says the control's abbreviation").not.toMatch(/\b(9|18)h\b/);
    expect(chosenIn(kindControl()), "the kind control still shows 18h beside a nine-hole 12.4: a handicap wrong by half").toBe("9");
    expect(indexBox().value, "the box goes on showing the 9.8 that was refused, not the 12.4 the club holds").toBe("12.4");
  });

  it("U5e-w the same where B's nine-hole 12.4 lands between the club's read and its write: the line-268 sentence, the control reads 9 and the box 12.4", async () => {
    await nineTypedOverANineHoleEntryNobodyShowed(true);
    expect(club.held.get(A_ROW), "CONTROL: B's save did not land at the write, so this proves nothing").toEqual({ handicap: 12.4, handicapType: "9" });
    const said = `${NAME}'s index was changed meanwhile. Look again before saving.`;
    expect(club.refused, "CONTROL: the press was not refused at the write").toEqual([said]);
    expect(theRowSays(said), "the row does not say the door's refusal").toBe(true);
    // The sentence names no figure: the redraw shows it (Two more, 2).
    expect(chosenIn(kindControl()), "after the write-time refusal the kind control still shows 18h beside a nine-hole 12.4").toBe("9");
    expect(indexBox().value, "after the write-time refusal the box goes on showing the refused 9.8").toBe("12.4");
  });

  it("U5f A types 9.8 again, over the nine-hole 12.4 now shown: stored as a nine-hole 9.8, sent with the figure and kind held, and no second refusal", async () => {
    await nineTypedOverANineHoleEntryNobodyShowed(false);
    const box = indexBox();
    await enter(box);
    await typeInto(box, "9.8");
    await leave(box);
    await theClubRedraws();
    const presses = pressesOf();
    expect(presses, "the 9.8 typed again was never sent").toHaveLength(2);
    expect(
      { from: presses[1].expectedFrom, kind: presses[1].expectedKind },
      "the press after the refusal does not travel with the figure and the kind the club holds (N6), so it is refused again, for ever",
    ).toEqual({ from: 12.4, kind: "9" });
    expect(club.refused, "the press typed over the 12.4 the secretary could now see was refused a second time").toHaveLength(1);
    expect(club.held.get(A_ROW), "the 9.8 typed again was not stored as a nine-hole 9.8").toEqual({ handicap: 9.8, handicapType: "9" });
    expect(screen.text(), "the refusal is still said after the save went through").not.toContain("meanwhile");
    expect(chosenIn(kindControl())).toBe("9");
    expect(indexBox().value).toBe("9.8");
  });

  it("U5g B stored an eighteen-hole 10.1; A chooses 9h over the 12.4 shown: refused, the control back at 18 and the box 10.1; chosen again: stored as a nine-hole 10.1", async () => {
    elsewhere({ handicap: 10.1, handicapType: "18" });
    await choose(kindControl(), "9");
    await theClubRedraws();
    expect(pressesOf(), "CONTROL: choosing 9h sent nothing, so this proves nothing").toHaveLength(1);
    expect(club.held.get(A_ROW), "the kind chosen over 12.4 was written onto B's 10.1, which the secretary never saw").toEqual({ handicap: 10.1, handicapType: "18" });
    const said = indexChangedMeanwhile(NAME, "10.1");
    expect(club.refused).toEqual([said]);
    expect(theRowSays(said), "the row does not say the door's refusal").toBe(true);
    expect(chosenIn(kindControl()), "the kind control stays on the 9h that was refused, beside an eighteen-hole 10.1").toBe("18");
    expect(indexBox().value, "the box does not show the 10.1 the club holds").toBe("10.1");

    await choose(kindControl(), "9");
    await theClubRedraws();
    expect(pressesOf(), "9h chosen again was never sent").toHaveLength(2);
    expect(club.refused, "9h chosen over the 10.1 the secretary could now see was refused a second time").toHaveLength(1);
    expect(club.held.get(A_ROW), "9h chosen again was not stored on the 10.1").toEqual({ handicap: 10.1, handicapType: "9" });
    expect(chosenIn(kindControl())).toBe("9");
  });
});
