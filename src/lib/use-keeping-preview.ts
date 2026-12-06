"use client";
import { useSearchParams } from "next/navigation";
import { keepingPreviewIn, previewModeOf, type ConsoleMode } from "@/lib/console-url";

/**
 * THE BROWSER'S SIDE OF `keepingPreview` (WA-36). Reads the preview the page was opened in off its own address and returns the
 * function that turns a path into that preview's address. `fallback` is for a menu that was drawn by the server as "in the preview"
 * when the address itself cannot say (a unit test with no router): it then keeps the plain preview.
 */
export function useKeepingPreview(fallback = false): (path: string) => string {
  const search = useSearchParams()?.toString() ?? "";
  const mode: ConsoleMode | null = previewModeOf(search) ?? (fallback ? "preview" : null);
  return (path) => keepingPreviewIn(path, mode);
}
