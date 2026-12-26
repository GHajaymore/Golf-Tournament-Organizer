import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType, ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { KeptRoundCards } from "@/components/KeptRoundCards";
import { clubHeldKey, madeByKey, pendingKey, pressOrderKey, strokeCardKeptAs, unansweredKey, type CardsKeptBy, type KeptReader } from "@/lib/domain/pending-card";
import type { KeptHole } from "@/lib/domain/phone-card";
import { act, pressable } from "./pressable";
import { readSource } from "./source";

/**
 * THE LIST OF WHAT A PHONE HOLDS HAS NOT COME, AND SAYS SO (golf ruling, 25 Dec 2026, L3).
 *
 * The list above My card is a file of its own, asked for by a phone that may hold something for it. With no signal, or after an update of
 * the app, it does not come, and the page was silent: silence there reads as "every score was sent". RULED: one line, only once the file
 * has been awaited for five seconds. It names nobody and gives no figure, for what is on the phone may be another player's; it says
 * "checking", for there may be nothing at all; and it goes when the list comes, whether or not the list then shows anything.
 */
const LINE = "Checking this phone for scores the club does not have. This needs a signal. If you have one and this line stays, open this page again.";

/** The list's file: held back until a row lets it come. One for each opening, as each opening of the page asks for its own. */
const file = vi.hoisted(() => ({ opening: 0, comes: null as null | (() => void), here: Promise.resolve() }));
vi.mock("next/dynamic", async () => {
  const { createElement: h, lazy } = await import("react");
  type Part = ComponentType<Record<string, unknown>>;
  return {
    // As Next does with no `loading` of its own: the part waits in the nearest boundary around it.
    default: (load: () => Promise<Part>) => {
      const parts = new Map<number, Part>();
      return function Later(props: Record<string, unknown>) {
        const { opening, here } = file;
        const part = parts.get(opening) ?? (lazy(() => here.then(load).then((is) => ({ default: is }))) as unknown as Part);
        parts.set(opening, part);
        return h(part, props);
      };
    },
  };
});
vi.mock("@/app/actions/tournament", () => ({
  saveScorecard: async () => {
    throw new TypeError("Failed to fetch");
  },
}));
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ refresh: () => {} }) }));

const n = null;
const ANN: CardsKeptBy = { door: "me", eventId: "zz-e1", playerId: "ann", round: "Round 1" };
const SIX_SEVEN: KeptHole[] = ["H6", "H7", n];
/** What zz-Ann's page left on the phone for zz-Bea, who is drawn on it no more. */
function lay(kept: Map<string, string>): void {
  const bea = { stageId: "r1", playerId: "bea", name: "zz-Bea", firstHole: 1 };
  kept.set(pendingKey("r1", "bea"), JSON.stringify(SIX_SEVEN));
  kept.set(clubHeldKey("r1", "bea"), JSON.stringify([n, n, n]));
  kept.set(unansweredKey("r1", "bea"), "[]");
  kept.set(pressOrderKey("r1", "bea"), JSON.stringify({ card: SIX_SEVEN, from: { p: "zzpage0001", seen: 0, n: [1, 2, n] } }));
  kept.set(madeByKey("r1", "bea"), JSON.stringify({ v: 1, ...strokeCardKeptAs(ANN, bea), names: null, copy: null, words: "", at: "" }));
}

let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const readBy = (playerId: string): KeptReader => ({ door: "me", eventId: "zz-e1", playerId });
const myCard = (playerId = "ann"): ReactElement => (
  <KeptRoundCards reader={readBy(playerId)} zone="Europe/London" locale="en-GB" cards={{ stageId: "r1", drawn: [playerId, "cat"] }}>
    <b>zz-the card</b>
  </KeptRoundCards>
);
/** The page opened anew, its list's file still on the way. */
const open = async (page = myCard()) => {
  phone.show(<i />);
  file.opening += 1;
  file.here = new Promise<void>((comes) => (file.comes = comes));
  phone.show(page);
  await wait(0);
};
const fileComes = async () => {
  await act(async () => {
    file.comes!();
    await file.here;
    // The part itself is read from the disk here, which no clock of ours moves.
    await import("@/components/KeptCards");
  });
  await wait(1_000);
};

beforeEach(async () => {
  vi.useFakeTimers();
  phone = await pressable(<i />);
  const { kept } = phone;
  const store = {
    get length() {
      return kept.size;
    },
    key: (i: number) => [...kept.keys()][i] ?? null,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, String(v)),
    removeItem: (k: string) => void kept.delete(k),
    clear: () => kept.clear(),
  };
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true, writable: true });
});
afterEach(() => {
  phone.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the list's file has not come, on My card", () => {
  it("held back for four seconds: the page is as it was, and nothing is said", async () => {
    lay(phone.kept);
    await open();
    await wait(4_000);
    expect(phone.text()).toBe("zz-the card");
  });

  it("for six: the line, above the card and once; and it goes when the list comes", async () => {
    lay(phone.kept);
    await open();
    await wait(6_000);
    expect(phone.text()).toBe(`${LINE}zz-the card`);
    await wait(60_000);
    expect(phone.text(), "it is said once, however long it takes").toBe(`${LINE}zz-the card`);
    await fileComes();
    expect(phone.text()).not.toContain("Checking this phone");
    expect(phone.text(), "CONTROL: the list came, with what the phone holds").toContain("zz-Bea, Round 1");
  });

  it("come within the five seconds: it is never said, then or later", async () => {
    lay(phone.kept);
    await open();
    await wait(2_000);
    await fileComes();
    expect(phone.text(), "CONTROL: the list is there").toContain("zz-Bea, Round 1");
    await wait(30_000);
    expect(phone.text()).not.toContain("Checking this phone");
  });

  it("another player's phone: the line names nobody and gives no figure, and goes though the list then shows nothing", async () => {
    lay(phone.kept);
    await open(myCard("dan"));
    await wait(6_000);
    expect(phone.text()).toBe(`${LINE}zz-the card`);
    expect(phone.text()).not.toMatch(/zz-(?:Ann|Bea)|\d/);
    await fileComes();
    expect(phone.text()).toBe("zz-the card");
  });

  it("CONTROL: a phone that holds nothing asks for no file, and is told nothing", async () => {
    await open();
    await wait(60_000);
    expect(phone.text()).toBe("zz-the card");
  });

  it("the page left before the five seconds: its timer goes with it, and the next opening waits its own five", async () => {
    lay(phone.kept);
    const set = vi.spyOn(globalThis, "setTimeout");
    const stopped = vi.spyOn(globalThis, "clearTimeout");
    await open();
    const at = set.mock.calls.findIndex(([, ms]) => ms === 5_000);
    expect(at, "nothing waits five seconds").toBeGreaterThanOrEqual(0);
    await wait(4_000);
    phone.show(<i />);
    await wait(0);
    expect(stopped.mock.calls.map(([timer]) => timer), "the timer was left running").toContain(set.mock.results[at].value);
    await open();
    await wait(4_000);
    expect(phone.text()).toBe("zz-the card");
    await wait(2_000);
    expect(phone.text()).toContain(LINE);
  });
});

describe("where it stands", () => {
  it("the server draws none of it, so its page and the first one on the phone are the same", async () => {
    const { KeptListComing } = await import("@/components/KeptListComing");
    expect(renderToStaticMarkup(<KeptListComing><b>zz-the list</b></KeptListComing>)).toMatch(/^(?:<!--\$-->)?<b>zz-the list<\/b>(?:<!--\/\$-->)?$/);
  });

  it("the round code's page, whose list comes the same way, waits for it the same way", () => {
    for (const page of ["KeptRoundCards.tsx", "PlayClient.tsx"]) {
      expect(readSource("src", "components", page), page).toMatch(/<KeptListComing>\s*<KeptList [^\n]*\/>\s*<\/KeptListComing>/);
    }
  });

  it("the sentence is written in one place, and the line has no press of its own", () => {
    const src = readSource("src", "components", "KeptListComing.tsx");
    expect(src).toContain(LINE);
    expect(src).not.toMatch(/<button|onClick|<a\b|<Link/);
  });
});
