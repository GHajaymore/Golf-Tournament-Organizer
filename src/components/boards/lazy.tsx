"use client";
import dynamic from "next/dynamic";
import { untilItComes } from "@/lib/play-files";

/**
 * A PART OF A BOARD THAT FEW EVENTS HAVE COMES IN ITS OWN FILE (the Leaderboard room), as Score entry's rare paths do
 * (`components/entry/lazy.tsx`, which says why nothing is lost by it): the week.
 */
export const WeekClient = dynamic(() => untilItComes(() => import("@/components/WeekClient").then((m) => m.WeekClient)));
