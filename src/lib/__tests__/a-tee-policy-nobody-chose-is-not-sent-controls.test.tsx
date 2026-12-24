import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every press of Save settings, as it was sent, and how the club decides it (set below, once the ruling's helper is imported). */
const club = vi.hoisted(() => ({
  sent: [] as unknown[][],
  decide: (args: unknown[]): { ok: boolean; error?: string } => ({ ok: args.length >= 0 }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/event",
}));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
function actionModule() {
  return new Proxy(
    {},
    {
      // Every action is there to be called: without this the mock has "no such export" the moment one is.
      has: () => true,
      get: (_t, key) => (typeof key === "string" && key !== "then" ? async () => ({ ok: true }) : undefined),
    },
  ) as Record<string, unknown>;
}
vi.mock("@/app/actions/courses", actionModule);
vi.mock("@/app/actions/tournament", actionModule);
vi.mock("@/app/actions/settings", () => ({
  saveOrganizationDefaults: async () => ({ ok: true }),
  regenerateRoundCode: async () => ({ ok: true }),
  saveTournamentSettings: async (...args: unknown[]) => {
    club.sent.push(args);
    return club.decide(args);
  },
}));
// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));

import { PlaySettings } from "@/components/PlaySettings";
import { DEFAULT_SETTINGS, SCORE_APPROVAL_LABEL, TEE_POLICY_LABEL, type TeePolicy, type TournamentSettings } from "@/lib/tournament-settings";
import { act, pressable } from "./pressable";
import { seenIn } from "./a-press-says-what-it-saw";

/**
 * CONTROLS FOR "THE TEE POLICY NOBODY CHOSE IS NOT SENT" (D19-UNTOUCHED-BOX), green on main and green after the cure.
 *
 * What the cure must not take away: with nobody else's change, a setting changed on Players & scoring is saved and the tee policy
 * stays as it was; a tee policy chosen is saved; and one chosen on a card that OPENED on the other organizer's policy is a plain edit
 * and saves, with nothing refused. The red rows are `a-tee-policy-nobody-chose-is-not-sent.test.tsx`; the club here answers as there.
 */
const OWN: TeePolicy = "own";
const FLIGHT: TeePolicy = "flight";
const ONE: TeePolicy = "one";
let held: TournamentSettings = { ...DEFAULT_SETTINGS };
const refused = (now: TeePolicy) => ({
  ok: false,
  error: `Who may play other tees was changed to “${TEE_POLICY_LABEL[now]}” on another screen. Look again before saving.`,
  // The figure held, under the name the door gives it (`saveTournamentSettings`: `changed: judged.changed`).
  changed: { teePolicy: now },
});
club.decide = (args) => {
  const sent = args[0] as Partial<TournamentSettings>;
  const seen = seenIn(args, "teePolicy");
  if (sent.teePolicy !== undefined && seen !== undefined && seen !== held.teePolicy && sent.teePolicy !== held.teePolicy) return refused(held.teePolicy);
  const { teePolicy, ...rest } = sent;
  held = { ...held, ...rest, ...(teePolicy === undefined ? {} : { teePolicy }) };
  return { ok: true };
};

const card = (settings: TournamentSettings) => (
  <PlaySettings
    mode="tournament"
    settings={settings}
    canEdit
    tees={[{ id: "t1", name: "White", courseRating: 71.2, slopeRating: 131, rated: true }]}
    defaultTeeId="t1"
    howInHere={false}
    shareHere={false}
    teesHere
  />
);

let screen: Awaited<ReturnType<typeof pressable>>;
const aMoment = () => new Promise<void>((r) => void setTimeout(r, 0));
const settled = async () => {
  await act(aMoment);
  await act(aMoment);
};
const radio = (words: string) =>
  screen.find(words, (n) => n.nodeName === "INPUT" && n.props.type === "radio" && (n.parentNode?.textContent ?? "").includes(words));
const choose = async (words: string) => {
  screen.fire(radio(words), "onChange");
  await settled();
};
const save = async () => {
  screen.press(screen.button(/Save settings$/));
  await settled();
};

beforeEach(async () => {
  club.sent.length = 0;
  held = { ...DEFAULT_SETTINGS, teePolicy: OWN };
  screen = await pressable(card(held));
});
afterEach(() => {
  screen.close();
});

describe("CONTROL: what Players & scoring still saves", () => {
  it("TPC1 nobody else changed anything: who signs off a result is saved, and the tee policy stays as it was", async () => {
    const other = held.scoreApproval === "staff" ? "players" : "staff";
    await choose(SCORE_APPROVAL_LABEL[other]);
    await save();
    expect(club.sent, "Save settings was never sent").toHaveLength(1);
    expect({ scoreApproval: held.scoreApproval, teePolicy: held.teePolicy }).toEqual({ scoreApproval: other, teePolicy: OWN });
  });

  it("TPC2 nobody else changed anything: one set for everyone chosen is saved", async () => {
    await choose(TEE_POLICY_LABEL[ONE]);
    await save();
    expect(held.teePolicy, "the policy the secretary chose was not saved").toBe(ONE);
  });

  it("TPC3 the card opened on another organizer's policy: one set for everyone chosen over it is saved, and nothing is refused", async () => {
    screen.close();
    held = { ...held, teePolicy: FLIGHT };
    screen = await pressable(card(held));
    expect(radio(TEE_POLICY_LABEL[FLIGHT]).props.checked, "CONTROL: the card did not open on the other organizer's policy").toBe(true);
    await choose(TEE_POLICY_LABEL[ONE]);
    await save();
    expect(held.teePolicy, "a policy chosen over the one the card showed was refused").toBe(ONE);
    expect(screen.text(), "a plain edit was refused").not.toMatch(/Look again before saving/);
  });
});
