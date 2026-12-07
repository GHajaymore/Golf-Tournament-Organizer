"use client";
import Link from "next/link";
import type { ComponentProps } from "react";
import { useKeepingPreview } from "@/lib/use-keeping-preview";

/**
 * THE ONE LINK OF THE CONSOLE (WA-36). `next/link` with the preview kept: a press inside `?stepper=1&build=1` lands on the room's
 * address with BOTH words still on it, so the walker is never moved silently back into the old rooms. Outside a preview it is
 * `next/link` unchanged. A path already carrying the preview is not doubled (`consoleUrl`), so a caller that built its address
 * through `keepingPreview` may pass it here too. Console files import it AS `Link`; `no-raw-links-in-the-console.test.ts` refuses
 * a file that reaches for `next/link` itself.
 */
export default function RoomLink({ href, ...rest }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const keep = useKeepingPreview();
  return <Link href={keep(href)} {...rest} />;
}
