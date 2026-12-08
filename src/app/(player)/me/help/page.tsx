import { Glossary } from "@/components/Glossary";
import { PlayerHelpSearch } from "@/components/PlayerHelpSearch";
import { screenName } from "@/lib/nav";
import { PlayerHelpGroups, PlayerStartHere } from "@/components/PlayerStartHere";
import { requirePlayerViewer } from "@/lib/page-helpers";
import { screenMetadata } from "@/lib/screen-metadata";
import { helpInClubWords } from "@/lib/player-help";
import { golfRegisterForEvent } from "@/lib/services/organization";
import { golfTermsFor } from "@/lib/domain/golf-terms";

export const metadata = screenMetadata("/me/help");

/**
 * HELP, FOR THE PLAYER (Ajay, 2026-10-10).
 *
 * The handful of things a player does, each as a question that opens onto
 * three or four short lines and a button to the screen it is about. Closed by
 * default: the page is a list of questions, and a player reads only the one
 * they came with.
 *
 * NOT A TAB — see PLAYER_HELP in `player-nav.ts`. The content is
 * `player-help.ts`, whose tests keep it covering every player screen and
 * naming only buttons the screens really draw; change that file in the same
 * pull request as any change to what a player sees or does.
 *
 * No model answers here, by decision: a written page cannot be confidently
 * wrong about a ruling, and costs nothing to run.
 */
export default async function PlayerHelpPage() {
  const session = await requirePlayerViewer();
  // The club's golf words — "Ask your organiser" to a British member.
  const words = golfTermsFor(session.eventId ? await golfRegisterForEvent(session.eventId) : "us");
  const topics = helpInClubWords(words);
  return (
    <>
      <div className="page-kicker">Your club</div>
      <h1 className="page-title">Help</h1>
      <p style={{ margin: "8px 0 16px", fontSize: 14 }}>
        Tap a question to see how. Not sure what a word means? <a href="#glossary">See the glossary</a>.
      </p>

      <PlayerHelpSearch topics={topics} opens={Object.fromEntries(topics.map((t) => [t.id, screenName(t.href)]))} />
      <PlayerStartHere words={words} />
      <PlayerHelpGroups topics={topics} />

      <Glossary words={words} compact />

      <p className="text-muted" style={{ margin: "18px 0 0", fontSize: 14 }}>
        Still stuck? Ask your {words.organizer}.
      </p>
    </>
  );
}
