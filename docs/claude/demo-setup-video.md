# The set-up demo video: a recorder, re-run with one press

> Written 2026-12-08. Read this when your task touches: `e2e/demo-setup-video.spec.ts`, `e2e/demo-video-captions.ts`,
> `e2e/demo-video-guard.ts`, `.github/workflows/demo-video.yml`, or the set-up screens the walk presses. Index: `CLAUDE.md`.

Ajay, 8 Dec: "I am also good with a real demo/video of the end to end tournament setup". His standing rules for any
demo video: real screens only; the invented demo club only; the launch cut is free (burned-in captions, any voice later).
The set-up screens are being redesigned, so this is a RECORDER that is re-run whenever they change, not one hand-made video.

## Running it

```
gh workflow run demo-video.yml --ref <branch>
```

Two jobs. **record** (Playwright's image, its own throwaway Postgres) builds the app and runs the one spec with video on:
a laptop recording (1280x800) and a phone recording (393x851). **convert** (a plain runner, which can install ffmpeg)
turns each `.webm` into an `.mp4` and uploads the artifact **demo-video**. A failed recording leaves **demo-video-failed**
(its video, trace and screenshots). No secret, no deploy, no production; `workflow_dispatch` only.

## What it walks

The secretary's real journey, as `e2e/secretary-first-event.spec.ts` (J1, J2) walks it, extended to the first scores:
the front door, sign up as a golf club, the emailed code, name the tournament and the club, the players from a list,
open entries, the dates and the course, the round (stroke play, net), launch, the tee sheet drawn and published, one
player's card typed in on Score entry, the board.

When a screen changes and a control moves, the step fails in words naming it (`test.step` titles and the menu's
"the walk has to be updated to the screens"): update the walk, then re-run the workflow. A journey budget breach
(`e2e/journey-budgets.ts`) is a separate thing: this spec counts nothing and holds no ceiling.

## Captions

One table, `DEMO_CAPTIONS` in `e2e/demo-video-captions.ts`. Before each step the spec draws a fixed bar into the page
(`aria-hidden`, no pointer events) with that step's words, and a ring where each press lands. Each entry names the guide
section (`src/lib/guide-steps.ts`) whose wording it reuses and the controls it names; `demo-setup-video-captions.test.ts`
holds both to the guide, and holds the words to the voice rules: never AI, artificial intelligence, assistant or smart; no
exclamation marks. **When the guide's wording for a control changes, the caption follows**, or that test goes red.

## Names, and the database

CI's database is throwaway, so the names are the invented demo club's (`docs/claude/demo-club.md`: Quillstone Golf Club,
its invented players and course), which look real on screen. Never a real person, club or course; every address is
`@example.invalid`. The `zz-` mark is the SHARED development database's rule, and this spec never touches that database:
`demoVideoRefusal` (`e2e/demo-video-guard.ts`) refuses unless `CI=true` and both database URLs are CI's own, asked by
`playwright.config.ts` before the global setup seeds anything and again by the spec. Fail closed: an unset variable is a
refusal.

## Not part of any round

`playwright.config.ts` ignores the file unless `E2E_DEMO_VIDEO=1` (and then matches ONLY it); the spec skips itself
without that variable; `scripts/qa/time-shard.mjs` leaves it out of the shards (no durations line needed); the manifest
lists it in `FULL_ONLY` only so `qa-framework.test.ts` knows the file, with a comment saying it runs in no round. Only
the workflow sets `E2E_DEMO_VIDEO`.

## What is not done

- No voice: the cut is captions only. A voice-over comes later.
- It was written without being run (no browsers on the desktop it was written on). Its first CI run is its first run;
  expect to adjust a selector on the phone, whose menu and folded sections the laptop never shows.
- The player's phone is not filmed: the first scores are typed in by the secretary on Score entry, which keeps the
  recording to one page.
