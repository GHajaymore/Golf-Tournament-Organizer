import "server-only";
import { NOT_PUBLISHED_DIGEST } from "@/lib/domain/score-refusal";

/**
 * A score pressed before the tournament was published to players. Its digest survives a production build, its message does not, so
 * the scoring screen can say why (`scoreRefusalWords`) instead of leaving "Not sent" bare.
 */
export class ScoreBeforePublish extends Error {
  digest = NOT_PUBLISHED_DIGEST;
}
