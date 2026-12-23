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
 * THE TEE POLICY NOBODY CHOSE IS NOT SENT, AND ONE CHOSEN OVER A POLICY NOBODY SAW IS REFUSED ONCE (D19-UNTOUCHED-BOX; the Golf
 * Product Lead's ruling of 22 Dec 2026, "Forms still to cover": the tee policy where `PlaySettings` draws it decides course
 * handicaps, rule 2). Hard cases written before the build, by the Test Engineer, not the builder.
 *
 * Players & scoring (the old card, as clubs see it today: it draws the tees). The secretary's screen was drawn with "A flight or a
 * player may play their own tees". Meanwhile another organizer saved "A flight may play its own tees".
 *
 *   TP1, TP2  The secretary changes who signs off a result, and saves. Only what they changed travels (rule 1): the other
 *             organizer's tee policy is kept. Today Save settings sends the whole card (`playSettingsToSave`), so the policy the
 *             screen was drawn with goes back over theirs: every player's Course Handicap follows tees nobody chose again.
 *   TP3       The secretary chooses "Everyone plays the tournament's tees" over the policy they saw: refused once, in words naming
 *             the policy now held, their choice kept on the card; Save settings again saves.
 *
 * RED on main, each for that reason. Controls (nobody else; the card opened on the other organizer's policy), green on main:
 * `a-tee-policy-nobody-chose-is-not-sent-controls.test.tsx`. The server half (`saveTournamentSettings` merges what it is sent) is
 * held by `a-figure-typed-over-a-changed-one-is-refused.audit.test.ts`.
 *
 * The club here answers as the ruling says it must: a press that says what its person saw (`seenIn`) is refused when the club holds
 * another policy, unless it holds the very one sent (rule 4); a press that says nothing of it is merged, as `saveTournamentSettings`
 * merges a `Partial` today. Where the builder has the screen write the refusal from a figure the club sends back, `refused` changes:
 * it has (#1895), so `refused` sends the policy held back as `changed`, as the door does.
 */
const OWN: TeePolicy = "own";
const FLIGHT: TeePolicy = "flight";
const ONE: TeePolicy = "one";
/** What the club holds, setting by setting. */
let held: TournamentSettings = { ...DEFAULT_SETTINGS };
const refused = (now: TeePolicy) => ({
  ok: false,
  error: `Who may play other tees was changed to “${TEE_POLICY_LABEL[now]}” on another screen. Look again before saving.`,
  // The figure held, under the name the door gives it (`saveTournamentSettings`: `changed: judged.changed`). The screen takes the
  // policy it names as the one now seen (the hook, R3 and N6); rule 2 words naming no figure move nothing (design for #1895, 3).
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
/** Another organizer's Save, elsewhere: the club now holds their policy. `drawn`: this screen has been drawn again with it. */
const anotherOrganizerSaves = async (policy: TeePolicy, drawn: boolean) => {
  held = { ...held, teePolicy: policy };
  if (drawn) {
    screen.show(card(held));
    await settled();
  }
};
const theOtherApproval = () => (held.scoreApproval === "staff" ? SCORE_APPROVAL_LABEL.players : SCORE_APPROVAL_LABEL.staff);

beforeEach(async () => {
  club.sent.length = 0;
  held = { ...DEFAULT_SETTINGS, teePolicy: OWN };
  screen = await pressable(card(held));
});
afterEach(() => {
  screen.close();
});

describe("Players & scoring: a tee policy nobody chose again is not sent over another organizer's", () => {
  it("TP1 the screen still shows its own policy; who signs off a result is changed and saved: the other organizer's policy is kept", async () => {
    await anotherOrganizerSaves(FLIGHT, false);
    await choose(theOtherApproval());
    await save();
    expect(club.sent, "Save settings was never sent, so this proves nothing").toHaveLength(1);
    expect(held.teePolicy, "the policy nobody chose again went with the press and undid the other organizer's: the handicaps follow it").toBe(FLIGHT);
  });

  it("TP2 the page was drawn again with the other organizer's policy before the save: it is still kept", async () => {
    await anotherOrganizerSaves(FLIGHT, true);
    await choose(theOtherApproval());
    await save();
    expect(club.sent, "Save settings was never sent, so this proves nothing").toHaveLength(1);
    expect(held.teePolicy, "the card's own copy of the policy, which nobody chose again, was sent over the other organizer's").toBe(FLIGHT);
  });
});

describe("Players & scoring: a tee policy chosen over one nobody saw is refused once (rule 2)", () => {
  it("TP3 one set for everyone chosen over the policy the card showed, after another organizer's: refused once, said, kept on the card; saved when pressed again", async () => {
    await anotherOrganizerSaves(FLIGHT, false);
    await choose(TEE_POLICY_LABEL[ONE]);
    await save();
    expect(held.teePolicy, "one set for everyone, chosen over the policy the secretary saw, was stored over the one they never saw, without a word").toBe(FLIGHT);
    expect(screen.text(), "the refusal does not name the policy now held").toMatch(
      new RegExp(`changed to .?${TEE_POLICY_LABEL[FLIGHT]}.? on another screen\\. Look again before saving\\.`),
    );
    expect(radio(TEE_POLICY_LABEL[ONE]).props.checked, "the secretary's choice is gone from the card").toBe(true);

    // The screen as the club now holds it, and Save settings again, over the policy now named.
    screen.show(card(held));
    await settled();
    await save();
    expect(held.teePolicy, "pressed again over the policy now named, it was still not saved").toBe(ONE);
  });
});
