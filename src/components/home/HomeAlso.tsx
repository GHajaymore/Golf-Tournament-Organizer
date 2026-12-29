import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";
import type { ConsoleMode } from "@/lib/console-url";
import type { ScreenKey } from "@/lib/domain/console-merges";
import { HOME_ALSO, alsoMoreSays, type AlsoRow, type HomeAlso as HomeAlsoAnswer } from "@/lib/domain/home-also";
import { movedDoor } from "@/lib/domain/moved-door";
import type { Role } from "@/lib/roles";

/**
 * ALSO WAITING (K7 piece H4; block E of the Home design of 27 Dec 2026): what else waits on the organizer, under the job, as
 * ruled rows. It replaces the "Needs you now" card on the new Home: the same lines (`needsYouNow`), a new look.
 *
 * IT DECIDES NOTHING. Which rows stand here, and that results waiting to be signed off are counted by kind, is the rule's answer
 * (`homeAlso`, handed in). Where a row leads is the one rule for a moved door (`movedDoor`), asked with the reader's own role.
 *
 * A ROW IS ONE LINE AND ONE LINK WORD, and the whole row is the press. Never a button, never filled: the one filled press on Home
 * is the Dock's. Its name for a reader is "<its words>: <its link word>". A dispute has its icon beside its words.
 * FOUR ROWS, THEN THE REST behind "and 3 more", which opens them in place.
 *
 * DRAWN ON THE SERVER: links only, no script and no sheet of its own (Home's rules are `home-sheet.ts`). The staff's: a member
 * reads no job and nothing that waits on one, so the page draws this for nobody else.
 */
export function HomeAlso({
  also,
  role,
  shown,
  previewMode,
}: {
  also: HomeAlsoAnswer;
  /** Who reads it: a door is never moved into a room for somebody else. */
  role: Role;
  /** The redesigned screens shown to this request (`screensShownFor`): a row whose door moved follows its room. */
  shown: ReadonlySet<ScreenKey> | undefined;
  /** The preview the request is in (`previewModeNow`): a moved door stays inside it. */
  previewMode: ConsoleMode | null;
}) {
  const row = (r: AlsoRow) => (
    <li key={r.says}>
      <Link
        className="h-also-row"
        data-home-also-row={r.key}
        href={movedDoor({ href: r.href, job: r.key, role, roundId: r.roundId }, shown, previewMode).href}
        aria-label={`${r.says}: ${r.action}`}
      >
        <span className="h-also-says">
          {r.warn && <Icon name="warning-circle" />}
          <span>{r.says}</span>
        </span>
        <span className="h-also-go">
          {r.action} <Icon name="arrow-right" />
        </span>
      </Link>
    </li>
  );
  return (
    <section className="h-also" aria-labelledby="home-also" data-home-also="">
      <h3 className="h-part-name" id="home-also">
        {HOME_ALSO}
      </h3>
      <ul className="h-also-rows">{also.rows.map(row)}</ul>
      {also.more.length > 0 && (
        <details className="h-also-rest" data-home-also-more="">
          <summary>{alsoMoreSays(also.more.length)}</summary>
          <ul className="h-also-rows">{also.more.map(row)}</ul>
        </details>
      )}
    </section>
  );
}
