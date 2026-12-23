import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** How a press is answered: it arrives; the club stores it and the answer is lost; or it is lost before it reaches the club. */
type Loss = "stored, answer lost" | "never reached the club";
type Answer = { ok: boolean; error?: string; changed?: Record<string, unknown>; said?: string };

/**
 * The club behind the card: every press of an action it judges, how the next ones are answered, how it judges each, and what was
 * thrown on to React (an error a press did not catch: with no boundary round the card, React takes the whole card off the screen).
 */
const club = vi.hoisted(() => {
  const state = {
    sent: [] as [string, ...unknown[]][],
    next: [] as Loss[],
    decide: {} as Record<string, (args: unknown[]) => Answer>,
    thrown: [] as unknown[],
  };
  // React looks this up as it loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = (e) => void state.thrown.push(e);
  return state;
});
function actionModule() {
  return new Proxy(
    {},
    {
      // Every action is there to be called: without this the mock has "no such export" the moment one is.
      has: () => true,
      get: (_t, key) =>
        typeof key === "string" && key !== "then"
          ? async (...args: unknown[]) => {
              const decide = club.decide[key];
              if (!decide) return { ok: true };
              club.sent.push([key, ...args]);
              const how = club.next.shift();
              if (how === "never reached the club") throw new TypeError("Failed to fetch");
              const answer = decide(args);
              if (how === "stored, answer lost") throw new TypeError("Failed to fetch");
              return answer;
            }
          : undefined,
    },
  ) as Record<string, unknown>;
}
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/event",
}));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/app/actions/courses", actionModule);
vi.mock("@/app/actions/settings", actionModule);
vi.mock("@/app/actions/tournament", actionModule);
// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));

import { PlaySettings } from "@/components/PlaySettings";
import { DEFAULT_SETTINGS, SCORE_APPROVAL_LABEL, TEE_POLICY_LABEL, type TeePolicy, type TournamentSettings } from "@/lib/tournament-settings";
import { act, pressable } from "./pressable";
import { seenIn } from "./a-press-says-what-it-saw";

/**
 * WHAT THE TEES PRESS SAID BELONGS TO THE SAVE THAT SENT THE TEES; A SAVE REFUSED OR UNANSWERED SENDS NO TEES (the join of #1895 with
 * main's #1892, 23 Dec 2026: the addendum to the merge design, rows N1 and N2). Hard cases by the Test Engineer, not the builder,
 * written before the join is built, from the ruling's words (N6f/n6: a started round keeps its tees, and the press says so beside
 * "Saved") and the one-button rule the card states ("two save models on one screen is how a club changes something, presses Save,
 * and finds half of it kept").
 *
 * Players & scoring, the tees drawn on this card. Round 1 has started on White.
 *
 *   N1   Blue chosen and saved: the tees door answers "Saved: Blue from Round 2. Round 1 keeps White, because it has started.", and
 *        the card says it (`role="status"`). Then the screen drawn again with Blue held; who signs off a result changed and saved,
 *        no tee changed: the sentence is GONE, because it was the earlier Save's and this one said nothing of tees. CONTROL in the
 *        same row: Yellow chosen and saved, and the sentence is the new answer's.
 *   N2   Who may play other tees chosen over a policy another screen changed meanwhile (rule 2, refused with `changed`), AND Blue
 *        chosen, in one Save: the tees door is not pressed, nothing is said of tees, Blue is still on the card, Save is still live.
 *        Twins: the settings answer lost (stored, and never reached the club): the same. CONTROL: nobody else's change, the same
 *        two choices: the tees door IS pressed with Blue (so "not pressed" above is not a door this file cannot reach).
 *
 * COLOURS, by reading (NOT RUN; nothing runs on the machine these were written on):
 *   (a) on d69a8acf1 (#1895's head, without main's #1892): N1 RED at its first expectation, "the tees door's sentence is not on the
 *       card": that card draws no tees sentence at all. N2, its twins and its CONTROL green.
 *   (b) on the join as the addendum's B.1 resolves `PlaySettings.save` (the branch's six lines AND main's `setTeesSaid("")`): all
 *       green. B.1 resolved to the branch's side alone leaves N1 red (no sentence ever drawn); to main's side alone leaves the file
 *       not compiling. Dropping only main's one line leaves N1 red at "the sentence is gone" (planted fault, `qa-breaks-1895-join`).
 *
 * The club here answers Save settings as `a-tee-policy-nobody-chose-is-not-sent.test.tsx` has it answer (rule 2 and rule 4), and the
 * tees door as main's `setEventDefaultTee` answers where a round keeps its own set: `{ ok: true, said }`. The words are this test's.
 */

const OWN: TeePolicy = "own";
const FLIGHT: TeePolicy = "flight";
const ONE: TeePolicy = "one";
const WHITE = "zz-tee-white";
const BLUE = "zz-tee-blue";
const YELLOW = "zz-tee-yellow";
const TEES = [
  { id: WHITE, name: "White", courseRating: 71.2, slopeRating: 131, rated: true },
  { id: BLUE, name: "Blue", courseRating: 72.4, slopeRating: 135, rated: true },
  { id: YELLOW, name: "Yellow", courseRating: 69.8, slopeRating: 126, rated: true },
];
const NAME: Record<string, string> = Object.fromEntries(TEES.map((t) => [t.id, t.name]));
/** The tees door's sentence where Round 1 has started on White and keeps it (n6). */
const keptSaid = (id: string) => `Saved: ${NAME[id]} from Round 2. Round 1 keeps White, because it has started.`;

const MAY_NOT_HAVE = /may not have saved|cannot tell whether this went through|may already have gone through/;
const NBSP = String.fromCharCode(160);
const plain = (words: string) => words.split(NBSP).join(" ");

/** What the club holds, setting by setting. */
let held: TournamentSettings = { ...DEFAULT_SETTINGS };
let screen: Awaited<ReturnType<typeof pressable>> | null = null;
const on = () => {
  if (!screen) throw new Error("nothing was drawn");
  return screen;
};
/** Every answer that can come has come, and the screen has been drawn with it. What React threw on is kept, not thrown here. */
const settled = async () => {
  for (let i = 0; i < 2; i++) {
    try {
      await act(async () => {
        await new Promise((done) => setTimeout(done, 0));
      });
    } catch (e) {
      club.thrown.push(e);
    }
  }
};
const sentTo = (action: string) => club.sent.filter(([name]) => name === action).map(([, ...args]) => args);
/** The set each press of the tees door named, in order. */
const teesPressed = () => sentTo("setEventDefaultTee").map(([id]) => id);

const card = (settings: TournamentSettings, defaultTeeId: string) => (
  <PlaySettings
    mode="tournament"
    settings={settings}
    canEdit
    tees={TEES}
    defaultTeeId={defaultTeeId}
    howInHere={false}
    shareHere={false}
    teesHere
  />
);
const radio = (words: string) =>
  on().find(words, (n) => n.nodeName === "INPUT" && n.props.type === "radio" && (n.parentNode?.textContent ?? "").includes(words));
const choose = async (words: string) => {
  on().fire(radio(words), "onChange");
  await settled();
};
const playedFrom = () => on().find("Played from", (n) => n.nodeName === "SELECT" && n.props.id === "default-tee");
const playFrom = async (id: string) => {
  on().fire(playedFrom(), "onChange", { target: { value: id } });
  await settled();
};
const saveSettings = () => on().find("Save settings", (n) => n.nodeName === "BUTTON" && /^(Save settings|Saved|Saving…)$/.test(plain(n.textContent).trim()));
const save = async () => {
  on().press(saveSettings());
  await settled();
};
/** Every line the card reads out politely (`role="status"`): the tees sentence, and any "changed on another screen" line. */
const statusLines = () =>
  on()
    .box.all()
    .filter((n) => n.nodeType === 1 && n.props.role === "status")
    .map((n) => plain(n.textContent).trim());
const tees = () => statusLines().filter((line) => /^Saved: /.test(line));
const theOtherApproval = () => (held.scoreApproval === "staff" ? SCORE_APPROVAL_LABEL.players : SCORE_APPROVAL_LABEL.staff);

beforeEach(() => {
  club.sent = [];
  club.next = [];
  club.thrown = [];
  held = { ...DEFAULT_SETTINGS, teePolicy: OWN };
  // The club cannot be asked after a failed press (`press-in-words.ts`): nobody can tell whether it went through.
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
  club.decide = {
    // Rule 2 and rule 4: a policy chosen over one the club no longer holds is refused, naming the one held, unless it is the one sent.
    saveTournamentSettings: (args) => {
      const sent = args[0] as Partial<TournamentSettings>;
      const seen = seenIn(args, "teePolicy");
      if (sent.teePolicy !== undefined && seen !== undefined && seen !== held.teePolicy && sent.teePolicy !== held.teePolicy) {
        return {
          ok: false,
          error: `Who may play other tees was changed to “${TEE_POLICY_LABEL[held.teePolicy]}” on another screen. Look again before saving.`,
          changed: { teePolicy: held.teePolicy },
        };
      }
      const settings = Object.fromEntries(Object.entries(sent).filter(([k]) => k in DEFAULT_SETTINGS)) as Partial<TournamentSettings>;
      held = { ...held, ...settings };
      return { ok: true };
    },
    // Main's tees door where Round 1 has started on White: the tournament's set is the one sent, and the press says who keeps what.
    setEventDefaultTee: (args) => ({ ok: true, said: keptSaid(String(args[0])) }),
  };
});
afterEach(() => {
  screen?.close();
  screen = null;
  vi.unstubAllGlobals();
});

describe("Players & scoring: the tees sentence is the Save's that sent the tees", () => {
  it("N1 Blue saved and said; then who signs off a result saved with no tee changed: the sentence is gone; Yellow saved: the new answer's", async () => {
    screen = await pressable(card(held, WHITE));
    await playFrom(BLUE);
    await save();
    expect(teesPressed(), "CONTROL: the tees door was not pressed with Blue, so nothing below proves anything").toEqual([BLUE]);
    expect(tees(), "the tees door's sentence is not on the card").toEqual([keptSaid(BLUE)]);

    // The page drawn again with what the club now holds: the tournament plays Blue.
    on().show(card(held, BLUE));
    await settled();
    await choose(theOtherApproval());
    await save();
    expect(teesPressed(), "CONTROL: no tee was changed, yet the tees door was pressed again").toEqual([BLUE]);
    expect(plain(saveSettings().textContent).trim(), "CONTROL: the second Save was not answered yes, so the card has no reason to speak").toBe("Saved");
    expect(tees(), "the sentence is gone: the earlier Save's tees sentence is still drawn beside a Save that sent no tees").toEqual([]);

    // CONTROL: the tee changed again; the sentence is the new answer's, not the old one's.
    await playFrom(YELLOW);
    await save();
    expect(teesPressed()).toEqual([BLUE, YELLOW]);
    expect(tees(), "the tees sentence is not the latest answer's").toEqual([keptSaid(YELLOW)]);
  });
});

describe("Players & scoring: a Save refused or unanswered sends no tees", () => {
  it("N2 a policy chosen over another screen's AND Blue chosen, one Save, refused (rule 2): no tees press, nothing said of tees, Blue kept, Save live", async () => {
    screen = await pressable(card(held, WHITE));
    held = { ...held, teePolicy: FLIGHT }; // another organizer's Save, elsewhere; this card still shows own tees
    await choose(TEE_POLICY_LABEL[ONE]);
    await playFrom(BLUE);
    await save();
    expect(sentTo("saveTournamentSettings"), "CONTROL: Save settings was never sent, so this proves nothing").toHaveLength(1);
    expect(held.teePolicy, "CONTROL: the club did not refuse the policy, so this is not the refused case").toBe(FLIGHT);
    expect(plain(on().text()), "CONTROL: the refusal is not said").toMatch(/Look again before saving\./);
    expect(teesPressed(), "the tees went to the club after the club refused the Save: half of one Save was kept").toEqual([]);
    expect(tees(), "the tees are said to be saved after a refused Save").toEqual([]);
    expect(playedFrom().props.value, "Blue, chosen on the card, is gone from it").toBe(BLUE);
    expect(saveSettings().props.disabled, "Save settings is shut, so Blue can never be sent").toBeFalsy();
    expect(plain(saveSettings().textContent).trim(), "a refused Save is called Saved").toBe("Save settings");
  });

  for (const how of ["stored, answer lost", "never reached the club"] as const) {
    it(`N2 twin: a policy and Blue chosen, one Save, the settings answer lost (${how}): no tees press, nothing said of tees, Blue kept, Save live`, async () => {
      screen = await pressable(card(held, WHITE));
      await choose(TEE_POLICY_LABEL[ONE]);
      await playFrom(BLUE);
      club.next = [how];
      await save();
      expect(held.teePolicy, "CONTROL: the club holds the wrong policy for this case").toBe(how === "stored, answer lost" ? ONE : OWN);
      expect(club.thrown, "the lost answer was thrown on to React, and took the card off the screen").toEqual([]);
      expect(plain(on().text()), "CONTROL: the lost answer is not said beside Save settings").toMatch(MAY_NOT_HAVE);
      expect(teesPressed(), "the tees went to the club behind a Save whose answer never came").toEqual([]);
      expect(tees(), "the tees are said to be saved behind a Save whose answer never came").toEqual([]);
      expect(playedFrom().props.value, "Blue, chosen on the card, is gone from it").toBe(BLUE);
      expect(saveSettings().props.disabled, "Save settings is shut, so Blue can never be sent").toBeFalsy();
      expect(plain(saveSettings().textContent).trim(), "a Save whose answer never came is called Saved").toBe("Save settings");
    });
  }

  it("N2 CONTROL nobody else's change, the same two choices: the settings are kept and the tees door is pressed with Blue", async () => {
    screen = await pressable(card(held, WHITE));
    await choose(TEE_POLICY_LABEL[ONE]);
    await playFrom(BLUE);
    await save();
    expect(held.teePolicy, "a policy chosen with nobody else's change was not kept").toBe(ONE);
    expect(teesPressed(), "the tees door is not reached from this card, so the rows above prove nothing").toEqual([BLUE]);
  });
});
