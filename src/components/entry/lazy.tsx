"use client";
import dynamic from "next/dynamic";
import { untilItComes } from "@/lib/play-files";
import "../card/card.css"; // here, not in CheckCards: a part loaded late brings no style sheet of its own (docs/claude/design.md)
import "../room/room.css";
import "./check-cards.css";

/**
 * THE SCORE-ENTRY PAGE'S RARE PATHS COME IN THEIR OWN FILES (weight slice S4, 11 Dec 2026).
 *
 * `entry/page.tsx` is a server component, so every client component it imported outright landed in the route's first load,
 * whatever round it was drawing: a stroke round downloaded the team card, the match keeper, the course prompt and the rest.
 * Each comes in its own file here. The page imports them from THIS file only (`score-entry-first-load.test.ts`).
 *
 * NOTHING A SCORER SEES IS LOST FOR IT. Each is `next/dynamic` with the server render ON: on a page opened afresh the server draws
 * the part and names its file in the page, so it is asked for at once. On a move inside the app the screen being left stays up until
 * the file is here. `untilItComes` asks again until it comes, so a lost signal is a wait, never a notice in a card's place.
 * (`orNeedsSignal` would put one there, and is for a part opened by a press, which writes to the server anyway.)
 *
 * THE PAGE WAKES WHOLE. No `loading` is given, so there is no Suspense edge: the part and everything round it go live together, once its
 * file is here. Until then the pads stay disabled (`usePageIsLive`) and what is typed is kept (`TypedBeforeLoad`). The
 * `import()` is written inside each call, which is what lets the server name the file.
 */
export const TeamEntryClient = dynamic(() => untilItComes(() => import("@/components/TeamEntryClient").then((m) => m.TeamEntryClient)));
export const TeamScoreImport = dynamic(() => untilItComes(() => import("@/components/TeamScoreImport").then((m) => m.TeamScoreImport)));
export const TeamClearScores = dynamic(() => untilItComes(() => import("@/components/TeamClearScores").then((m) => m.TeamClearScores)));
export const CasualRoundPanel = dynamic(() => untilItComes(() => import("@/components/CasualRoundPanel").then((m) => m.CasualRoundPanel)));
// ONE FILE FOR THE THREE: "Confirm result" first appears when the deciding hole is tapped, on a page already open, so its file must be here by then.
export const MatchKeeper = dynamic(() => untilItComes(() => import(/* webpackChunkName: "entry-match" */ "@/components/MatchKeeper").then((m) => m.MatchKeeper)));
export const ConfirmMatchResult = dynamic(() => untilItComes(() => import(/* webpackChunkName: "entry-match" */ "@/components/ConfirmMatchResult").then((m) => m.ConfirmMatchResult)));
export const ReopenMatchResult = dynamic(() => untilItComes(() => import(/* webpackChunkName: "entry-match" */ "@/components/ConfirmMatchResult").then((m) => m.ReopenMatchResult)));
export const CheckCards = dynamic(() => untilItComes(() => import("@/components/entry/CheckCards").then((m) => m.CheckCards)));
export const CourseSetupPrompt = dynamic(() => untilItComes(() => import("@/components/CourseSetupPrompt").then((m) => m.CourseSetupPrompt)));
