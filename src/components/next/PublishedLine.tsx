"use client";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { Icon } from "../Icon";
import { takeDownPublished, usePublishedLine } from "./publish-draw";

/** What "Publish to players" did, on the screen it was pressed on, until she presses anything or leaves the screen. */
export function PublishedLine() {
  const path = usePathname();
  const said = usePublishedLine();
  useEffect(() => {
    if (!said) return;
    if (said.path !== path) return takeDownPublished();
    const gone = ["click", "popstate"];
    gone.forEach((e) => window.addEventListener(e, takeDownPublished, true));
    return () => gone.forEach((e) => window.removeEventListener(e, takeDownPublished, true));
  }, [said, path]);
  if (!said || said.path !== path) return null;
  return (
    <p role="status" data-published-line="" style={{ margin: "0 0 14px", fontSize: 14, lineHeight: 1.5, color: "var(--color-text)" }}>
      <Icon name="check-circle" /> {said.text}
    </p>
  );
}
