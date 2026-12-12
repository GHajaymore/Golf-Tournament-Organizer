"use client";
import dynamic from "next/dynamic";
import { untilItComes } from "@/lib/play-files";

/**
 * THE SCORE-ENTRY PAGE'S RARE PATHS COME IN THEIR OWN FILES (weight slice S4, 11 Dec 2026).
 *
 * `entry/page.tsx` is a server component, so every client component it imported outright landed in the route's first load,
 * whatever round it was drawing: a stroke round downloaded the team card, the match keeper, the course prompt and the rest.
 * Each is a file of its own here. The page imports them from THIS file only (`entry-page-rare-paths-are-lazy.test.ts`).
 *
 * NOTHING A SCORER SEES IS LOST FOR IT. Each is `next/dynamic` with the server render ON: the server still draws the part, so it
 * is on the screen with the page, and `next/dynamic` sends the part's file with the page, asked for at once. The part is
 * drawn by the server, so there is always something on screen while its script comes, and `untilItComes` asks again until the
 * file arrives: a signal lost after the page loaded never turns a card into a notice or an error screen. (`orNeedsSignal` would,
 * and is for a part opened by a press, which writes to the server anyway.) A pad drawn before its script stays disabled
 * (`usePageIsLive`), as it always has. The `import()` is written inside each call, which is what lets the server preload it.
 */
export const TeamEntryClient = dynamic(() => untilItComes(() => import("@/components/TeamEntryClient").then((m) => m.TeamEntryClient)));
export const TeamScoreImport = dynamic(() => untilItComes(() => import("@/components/TeamScoreImport").then((m) => m.TeamScoreImport)));
export const CasualRoundPanel = dynamic(() => untilItComes(() => import("@/components/CasualRoundPanel").then((m) => m.CasualRoundPanel)));
export const MatchKeeper = dynamic(() => untilItComes(() => import("@/components/MatchKeeper").then((m) => m.MatchKeeper)));
export const ConfirmMatchResult = dynamic(() => untilItComes(() => import("@/components/ConfirmMatchResult").then((m) => m.ConfirmMatchResult)));
export const ReopenMatchResult = dynamic(() => untilItComes(() => import("@/components/ConfirmMatchResult").then((m) => m.ReopenMatchResult)));
export const CourseSetupPrompt = dynamic(() => untilItComes(() => import("@/components/CourseSetupPrompt").then((m) => m.CourseSetupPrompt)));
