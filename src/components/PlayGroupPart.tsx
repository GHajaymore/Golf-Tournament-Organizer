"use client";
import type { ComponentProps } from "react";
import { GroupScoring } from "./GroupScoring";
import { EndCheckPanel, FollowRefresh, GroupCardFollow, KeepingBar, type EndCheckView } from "./PlayGroupKeeping";

/**
 * WHAT A GROUP'S ROUND ADDS TO THE ROUND-CODE CARD: the line saying who keeps it, the scorer's
 * card for everybody, and a following phone's read-only one. Not downloaded by a player keeping
 * only their own card.
 *
 * ONE component for all three, on purpose. The line is drawn wherever there is a group, so the
 * server sends this file with the page and the other two are in the phone with it: a card that
 * moves to another phone, or is taken back, changes part with nothing left to fetch.
 */
type Props =
  | ({ part: "bar" } & ComponentProps<typeof KeepingBar>)
  | ({ part: "keep" } & ComponentProps<typeof GroupScoring>)
  | ({ part: "follow"; check?: EndCheckView; onSigned: (writeNo?: number) => void } & ComponentProps<typeof GroupCardFollow>);

export function PlayGroupPart(props: Props) {
  if (props.part === "bar") return <KeepingBar {...props} />;
  if (props.part === "keep") return <GroupScoring {...props} />;
  return (
    <>
      <FollowRefresh />
      <GroupCardFollow view={props.view} holes={props.holes} firstHole={props.firstHole} pars={props.pars} />
      {/* Each player confirms their OWN card, whoever kept it (Rule 3.3b). */}
      {props.check && <EndCheckPanel check={props.check} onSigned={props.onSigned} />}
    </>
  );
}
