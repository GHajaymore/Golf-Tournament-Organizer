"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { MoreInfo } from "@/components/MoreInfo";
import Link from "@/components/RoomLink";
import { NOTICE_DONE } from "@/lib/domain/entries-room";

/** One thing the room owes: its words, the rest of them an ⓘ away, and where it is put right when that is another screen. */
export interface RoomNotice {
  id: string;
  says: string;
  more?: string;
  link?: { says: string; href: string };
}

/** How many are drawn before "and 2 more" is pressed. */
const FIRST = 2;

/**
 * THE ROOM'S ONE PLACE FOR NOTICES, AND IT STANDS STILL (page 80, 6.2): what was owed when the page opened, and nothing that came
 * later (the Dock says that), because the list of players is under it. One that is put right says so in its own line, and the place
 * is never lower than it has been.
 */
export function RoomNotices({ now }: { now: readonly RoomNotice[] }) {
  const [opened] = useState(now);
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const stood = useRef({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.minHeight = "";
    const { offsetWidth: width, offsetHeight: high } = el;
    const height = width === stood.current.width ? Math.max(high, stood.current.height) : high;
    stood.current = { width, height };
    el.style.minHeight = `${height}px`;
  });
  if (opened.length === 0) return null;
  const rest = opened.length - FIRST;
  return (
    <div ref={box} className="f-notices" data-room-notices="">
      {(all ? opened : opened.slice(0, FIRST)).map((was) => {
        const live = now.find((n) => n.id === was.id);
        const n = live ?? was;
        return (
          <div key={n.id} className="f-notice" data-notice={n.id}>
            <span className="f-notice-mark">{live ? <Icon name="warning-circle" /> : NOTICE_DONE}</span>
            <span>
              {n.more ? <MoreInfo short={n.says}>{n.more}</MoreInfo> : n.says} {live && n.link && <Link href={n.link.href}>{n.link.says}</Link>}
            </span>
          </div>
        );
      })}
      {rest > 0 && !all && (
        <button type="button" className="r-press" onClick={() => setAll(true)}>
          and {rest} more
        </button>
      )}
    </div>
  );
}
