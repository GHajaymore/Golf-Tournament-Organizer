import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import { GUIDE_STEPS } from "../guide-steps";
import { KNOCKOUT_DRAW_LINE } from "../domain/create-answers";
import { guideLabelsOf, guideShapeProblems } from "./guide-word-checks";

/**
 * The step-by-step guide names buttons. A guide that names a button the app no
 * longer has sends an organizer looking for something that isn't there, so the
 * labels it leans on hardest are held to the screens that draw them. Reword a
 * button, and this turns red until the guide is reworded too.
 *
 * Read through `readSource`, so a label surviving only in a comment does not
 * count as the button still existing.
 */

const PINNED: [label: string, file: string][] = [
  ["Open entries", "src/lib/registration.ts"],
  ["Close entries", "src/lib/registration.ts"],
  ["Reopen entries", "src/lib/registration.ts"],
  ["Save entry terms", "src/components/EntryTermsCard.tsx"],
  ["Keep their money as it is", "src/components/OrgKindPicker.tsx"],
  ["Switch anyway", "src/components/OrgKindPicker.tsx"],
  ["Generate flights", "src/components/GroupingControls.tsx"],
  ["Re-work this side’s allowance", "src/lib/domain/best-ball-side-rework.ts"],
  ["Save & publish", "src/components/FoursomeMaker.tsx"],
  ["Publish the tee sheet", "src/components/FoursomeMaker.tsx"],
  ["Publish to players", "src/lib/domain/launch-words.ts"],
  ["Make results final", "src/lib/domain/event-next.ts"],
  ["Reopen tournament", "src/components/launch/FinalConfirm.tsx"],
  ["Import scores", "src/components/EntryModes.tsx"],
  ["Suspend play now", "src/components/PlayStatusControl.tsx"],
  ["Start this game", "src/components/ContestsClient.tsx"],
  ["Everyone with a card", "src/components/SkinsPotClient.tsx"],
  // The committee correction replaces the blanket Unlock (state machine PR 5b): the one button, on every banner and the dashboard.
  ["Make a committee correction", "src/components/CommitteeCorrection.tsx"],
  // Day-of field changes (PR A): the under-way Entries screen.
  ["Withdraw", "src/components/RegistrationClient.tsx"],
  ["Put back", "src/components/WithdrawnList.tsx"],
  ["Add late entry", "src/components/RegistrationClient.tsx"],
  ["Save scorecard", "src/components/StrokePlayEntry.tsx"],
  // What a refused match hole is sent with (19 Dec 2026): the words on the screen and the two buttons are one constant each.
  ["Save them now", "src/lib/domain/score-refusal.ts"],
  ["Try saving again", "src/lib/domain/score-refusal.ts"],
  ["Certify my card", "src/components/PlayerCard.tsx"],
  ["Change my card", "src/components/CertifiedCard.tsx"],
  ["Keep the certified card", "src/components/DeskCertifiedCard.tsx"],
  ["Change it", "src/components/DeskCertifiedCard.tsx"],
  // The same question before a match confirmed since the page was drawn is changed (27 Dec 2026).
  ["Keep the confirmed result", "src/lib/domain/confirmation-seen.ts"],
  ["Draw sides automatically", "src/components/TeamsClient.tsx"],
  // A team cup's lineup has one door (H10, 14 Dec 2026).
  ["Remove match", "src/components/CupLineup.tsx"],
  ["Take the announcement back", "src/components/CupLineup.tsx"],
  ["Change and clear the lineup", "src/lib/domain/cup-lineup.ts"],
  ["Divide the field", "src/components/BracketFlights.tsx"],
  // The secretary's home (2026-10-24): its copy card, and the buttons its job lines carry.
  ["Create the copy", "src/components/CopyLastEvent.tsx"],
  ["Approve entries", "src/lib/domain/needs-you-now.ts"],
  ["Open score entry", "src/lib/domain/needs-you-now.ts"],
  // Since the state machine's PR 6 the tournament's own job is the dashboard's next action, in its words.
  ["Make results final", "src/lib/domain/tournament-status.ts"],
  // The Print kit (2026-10-23) and its doors.
  ["Reprint these", "src/components/print/PrintKitClient.tsx"],
  ["Print the signs", "src/components/event/RoundCodes.tsx"],
  ["Share", "src/components/event/RoundCodes.tsx"],
  ["Print…", "src/components/teetimes/PrintDoor.tsx"],
  ["Print…", "src/components/boards/CupView.tsx"],
  // Member or guest (the no-email player identity, PR 1): the CSV preview's buttons.
  ["Download template", "src/components/RegistrationClient.tsx"],
  // Cut A (event-first, 15 Nov): the members list asked for at the draw and offered on Entries.
  ["Import members", "src/components/ImportMembers.tsx"],
  ["Settled by a play-off?", "src/components/FirstPlaceSettle.tsx"],
  ["Add a player", "src/components/ImportMembers.tsx"],
  ["Create tournament", "src/components/CreateFirstTournament.tsx"],
  ["Make guest", "src/components/RegistrationClient.tsx"],
  ["Make member", "src/components/RegistrationClient.tsx"],
  ["Choose another file", "src/components/RegistrationClient.tsx"],
  // A guest's player link panel (J39/J40): its words are the link's one module, drawn by PlayerLinkPanel.
  ["Player link", "src/lib/domain/player-link.ts"],
  ["Show QR", "src/lib/domain/player-link.ts"],
  ["Read it out", "src/lib/domain/player-link.ts"],
  ["Copy link", "src/lib/domain/player-link.ts"],
  ["New link", "src/lib/domain/player-link.ts"],
  ["Turn off link", "src/lib/domain/player-link.ts"],
  // PR 2 (S8): the panel's mute, from the same words module.
  ["Mute in messages", "src/lib/domain/player-link.ts"],
  ["Unmute in messages", "src/lib/domain/player-link.ts"],
  // PR 3: player link slips on the Print kit, from the slips' one words module.
  ["Make new links for all", "src/lib/domain/player-link-slips.ts"],
  ["Print the new slips", "src/lib/domain/player-link-slips.ts"],
];

describe("the step-by-step guide names buttons the app really has", () => {
  const labels = guideLabelsOf(GUIDE_STEPS);

  for (const [label, file] of PINNED) {
    it(`"${label}" is in the guide and on its screen`, () => {
      expect(labels.has(label), `the guide no longer mentions "${label}"`).toBe(true);
      // JSX writes "&" as "&amp;" in text, so read the screen the way it renders.
      const screen = readSource(file).replace(/&amp;/g, "&");
      expect(screen, `${file} no longer draws "${label}"`).toContain(label);
    });
  }

  it("CONTROL: a label no screen draws is caught", () => {
    expect(readSource("src/components/FoursomeMaker.tsx")).not.toContain("Publish the tee sheet now please");
  });

  it("has every part the contents promise, with an id and blocks", () => {
    expect(GUIDE_STEPS.length).toBeGreaterThanOrEqual(10);
    expect(guideShapeProblems(GUIDE_STEPS)).toEqual([]);
  });
});

describe("the guide says how a knockout is drawn as the create screen does", () => {
  it("by handicap, lowest first, unless another way is chosen on Bracket", () => {
    const row = GUIDE_STEPS.flatMap((s) => s.blocks)
      .flatMap((b) => (b.kind === "table" ? b.rows : []))
      .find((r) => r[0] === "Match Play — knockout");
    expect(row, "the guide has no row for a knockout").toBeDefined();
    expect(row?.[1]).toContain("Drawn by handicap, lowest first");
    expect(row?.[1]).toContain(KNOCKOUT_DRAW_LINE.replace("The draw: ", "Drawn "));
  });
});

describe("the guide's Weather step", () => {
  it("says that completing the tournament ends a suspension", () => {
    const weather = GUIDE_STEPS.flatMap((s) => s.blocks)
      .flatMap((b): readonly unknown[] => ("items" in b ? b.items : []))
      .filter((i) => typeof i === "string" && i.startsWith("**Weather**"));
    expect(weather).toHaveLength(1);
    expect(weather[0]).toContain("Completing the tournament ends a suspension by itself: nobody is told to play on");
  });
});

describe("the guide's word for a tee sheet that stays back (the ruling on the words, 28 Dec 2026)", () => {
  /** Every sentence the guide says a sheet in. */
  const sentences = GUIDE_STEPS.flatMap((s) => s.blocks).flatMap((b) => JSON.stringify(b).split(/(?<=[.?!])\s/)).filter((x) => /\bsheets?\b/.test(x));

  it("RED: a sheet is published or not published; only a message is sent", () => {
    expect(sentences.length, "CONTROL: the guide speaks of sheets").toBeGreaterThan(20);
    expect(sentences.filter((x) => /\b(?:is|are) not sent\b/.test(x))).toEqual([]);
  });
});

describe("the guide teaches money in the order a tournament office does", () => {
  const text = (s: (typeof GUIDE_STEPS)[number]) => JSON.stringify(s.blocks);
  const index = (id: string) => GUIDE_STEPS.findIndex((s) => s.id === id);

  it("sets money and the prize list up BEFORE the Launch part (setup audit item 16)", () => {
    const setup = GUIDE_STEPS.findIndex((s) => text(s).includes("[[Add a prize]]"));
    expect(setup, "the guide never says how to write the prize list").toBeGreaterThan(-1);
    expect(setup, "the prize list is taught after publishing").toBeLessThan(index("launch"));
    const modes = GUIDE_STEPS.findIndex((s) => text(s).includes("Tournament kitty"));
    expect(modes, "the money modes are taught after publishing").toBeLessThan(index("launch"));
  });

  it("points at the menu Prizes & payouts is actually in", () => {
    const where = GUIDE_STEPS.flatMap((s) => s.blocks)
      .filter((b): b is { kind: "where"; text: string } => b.kind === "where" && b.text.includes("Prizes & side games"));
    expect(where.length, "no part says where Prizes & side games is").toBeGreaterThan(0);
    for (const w of where) {
      expect(w.text, "Prizes & side games is in Set up, not Afterwards or Results").not.toMatch(/(?:Afterwards|Results)\s*→\s*Prizes/);
      expect(w.text).toMatch(/Set up\s*→\s*Prizes/);
    }
  });
});
