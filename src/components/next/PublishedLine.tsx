"use client";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { Icon } from "../Icon";
import { takeDownPublished, usePublishedLine } from "./publish-draw";

/** What "Publish to players" did, on the screen it was pressed on, until that screen is left or reloaded, or the saved sheet on Tee times changes. */
export function PublishedLine() {
  const path = usePathname();
  const said = usePublishedLine();
  useEffect(() => {
    if (said && said.path !== path) takeDownPublished();
  }, [said, path]);
  if (!said || said.path !== path) return null;
  return (
    <p role="status" data-published-line="" style={{ margin: "0 0 14px", fontSize: 14, lineHeight: 1.5, color: "var(--color-text)" }}>
      <Icon name="check-circle" /> {said.text}
    </p>
  );
}
