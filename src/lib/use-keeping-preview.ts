"use client";
import { useSearchParams } from "next/navigation";
import { keepingPreviewIn, previewModeOf, type ConsoleMode } from "@/lib/console-url";

/**
 * THE BROWSER'S SIDE OF `keepingPreview` (WA-36). Reads the preview the page was opened in off its own address and returns the
 * function that turns a path into that preview's address. The address is the only witness: nothing is drawn "in a preview" that
 * the address does not say (the stepper's switch, which once drew a menu as a preview, is gone).
 */
export function useKeepingPreview(): (path: string) => string {
  const search = useSearchParams()?.toString() ?? "";
  const mode: ConsoleMode | null = previewModeOf(search);
  return (path) => keepingPreviewIn(path, mode);
}
