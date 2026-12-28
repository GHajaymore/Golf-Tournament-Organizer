import type { NextJob } from "@/lib/domain/event-next";
import { publishNowSays } from "@/lib/domain/publish-lines";

/**
 * THE SENTENCE ABOVE THE OUTLINED PUBLISH BUTTON, BESIDE A WAIT (the Golf Product Lead's ruling 19, 27 Dec 2026).
 *
 * "Entries close Fri 15 Jan · nothing to do until then" is true and stays word for word; publishing early is a choice a club
 * really makes. So one muted sentence says it is a choice, directly above the outlined button Home's job draws (piece H2).
 *
 * IT ASKS THE RULE ITSELF (`publishNowSays`), so it cannot be drawn where publishing would be refused, where Publish is not offered,
 * or beside a job that is not a wait: whoever mounts it hands the facts, never the verdict. Drawn on the server, with its one rule
 * in Home's own sheet; nothing mounts it until Home's job does, and `home` is still "building".
 */
export function PublishNow({
  job,
  offered,
  launch,
}: {
  /** The event's one job (`eventNext(...).job`). */
  job: Pick<NextJob, "key">;
  /** Publish is offered beside the job on this screen, to this person (`nowOn(...).offer`). */
  offered: boolean;
  /** The machine's answer to Publish; null for somebody who is handed no box. */
  launch: { enabled: boolean } | null;
}) {
  const says = publishNowSays({ job, offered, launch });
  if (says === null) return null;
  return (
    <p className="h-rather" data-publish-now="">
      {says}
    </p>
  );
}
