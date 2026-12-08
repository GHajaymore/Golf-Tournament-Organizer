/**
 * THE WORDS ON THE SET-UP DEMO VIDEO, in ONE table (Ajay, 8 Dec 2026: "a real demo/video of the end to end
 * tournament setup"; the recorder is `e2e/demo-setup-video.spec.ts`, run by `.github/workflows/demo-video.yml`).
 *
 * Each step of the walk is announced by one caption bar burned into the page before the step is done. The
 * words are plain, say what the person is about to do, and use the labels the organizer's guide uses
 * (`src/lib/guide-steps.ts`; `guide` names the section the wording comes from, and the unit test
 * `demo-setup-video-captions.test.ts` holds every named control to that section's text).
 *
 * House rules for the words (held by the same test): never the words AI, artificial intelligence, assistant or
 * smart; no exclamation marks; one sentence a step, short enough for a phone's width.
 *
 * Pure data and one function: nothing here imports a browser, so a unit test can read it.
 */

export type DemoStepKey =
  | "front-door"
  | "sign-up"
  | "verify"
  | "create"
  | "players"
  | "course"
  | "format"
  | "open-entries"
  | "launch"
  | "tee-sheet"
  | "publish"
  | "first-scores"
  | "board"
  | "the-end";

export type DemoCaption = {
  /** The caption bar's words. */
  words: string;
  /** The guide section (`GUIDE_STEPS[].id`) whose wording this reuses; null for a step the guide does not name. */
  guide: string | null;
  /** Controls the words name between brackets in the guide, which the section must still say. */
  controls: string[];
};

export const DEMO_CAPTIONS: Record<DemoStepKey, DemoCaption> = {
  "front-door": { words: "Start at the front door: sign up as a golf club", guide: "start", controls: [] },
  "sign-up": { words: "Your name, your email and a password. Nothing else is needed", guide: "start", controls: [] },
  verify: { words: "Type the six-digit code sent to your email to confirm it is yours", guide: "start", controls: [] },
  create: { words: "Name your tournament and your club, then press Create tournament", guide: "start", controls: ["Create tournament"] },
  players: { words: "Add your players: paste a list or type them", guide: "field", controls: [] },
  "open-entries": { words: "Open entries to share a sign-up link with your members", guide: "field", controls: ["Open entries"] },
  course: { words: "Pick the dates and the course. The tees come with it", guide: "create", controls: [] },
  format: { words: "Choose how it is played: stroke play, scored on net", guide: "rounds", controls: [] },
  launch: { words: "Press Launch tournament when the set-up is done", guide: "launch", controls: ["Launch tournament"] },
  "tee-sheet": { words: "The tee sheet draws the groups for you", guide: "draw", controls: [] },
  publish: { words: "Publish the tee sheet and every player sees their tee time", guide: "draw", controls: ["Publish the tee sheet"] },
  "first-scores": { words: "On the day, scores go in hole by hole", guide: "day", controls: [] },
  board: { words: "The board updates as the scores come in", guide: "day", controls: [] },
  "the-end": { words: "That is a tournament, set up and under way", guide: null, controls: [] },
};

/** Words that may never appear on the video (CLAUDE.md voice rules for anything shown to the public). */
export const CAPTION_NEVER = [/\bAI\b/i, /artificial intelligence/i, /\bassistant\b/i, /\bsmart\b/i, /!/];

/** What is wrong with a caption's words, in a sentence each; empty when it is fine. */
export function captionProblems(words: string): string[] {
  const found: string[] = [];
  for (const never of CAPTION_NEVER) if (never.test(words)) found.push(`“${words}” matches ${never}`);
  if (words.trim() === "") found.push("an empty caption");
  if (words.length > 90) found.push(`“${words}” is ${words.length} characters: too long for a phone's width`);
  return found;
}

/** The caption bar's words for a step. Throws on a step the table lacks, so a typo cannot film a blank bar. */
export function captionFor(key: DemoStepKey): string {
  const c = DEMO_CAPTIONS[key];
  if (!c) throw new Error(`no caption for the step “${key}”`);
  return c.words;
}
