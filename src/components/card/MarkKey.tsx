import { scoreWord } from "@/lib/domain/score-payload";
import { markFor } from "./marks";

/** Sample strokes on a par 4: the key's words and marks come from the one rule. */
const SAMPLES = [3, 2, 5, 6] as const;

/**
 * The visible key line under a card: each mark with its word. It is for sighted
 * users and `aria-hidden`, because every cell already speaks its own mark. The
 * words are `scoreWord` over a sample, so they cannot drift from the rule.
 */
export function MarkKey() {
  return (
    <ul className="c-key" aria-hidden="true">
      {SAMPLES.map((s) => (
        <li key={s}>
          <span className={`c-n ${markFor(s, 4)}`}>{s}</span>
          {scoreWord(s, 4)}
          {s === 6 ? " or worse" : ""}
        </li>
      ))}
      <li>
        <span className="c-dots-key">
          <i />
        </span>
        Stroke received
      </li>
    </ul>
  );
}
