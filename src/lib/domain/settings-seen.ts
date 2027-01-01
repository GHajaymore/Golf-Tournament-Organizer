import { ATTENDANCE_MODE_LABEL } from "@/lib/domain/attendance";
import {
  ATTEST_BY_LABEL,
  LEADERBOARD_VISIBILITY_LABEL,
  PLAYER_ACCESS_LABEL,
  SCORE_APPROVAL_LABEL,
  SCORE_ENTRY_BY_LABEL,
  SCORE_ENTRY_WINDOW_LABEL,
  TEE_POLICY_LABEL,
  type TournamentSettings,
} from "@/lib/tournament-settings";

/**
 * A TOURNAMENT'S SETTING, AS THE CLUB SAYS IT WAS CHANGED ON ANOTHER SCREEN (D19-UNTOUCHED-BOX): what the setting is called, and the
 * answer held now, in the words its own control uses. The door that judges a press (`saveTournamentSettings`) is the one reader.
 */
export const SETTING_SUBJECT: Readonly<Record<keyof TournamentSettings, string>> = {
  teePolicy: "Who may play other tees",
  scoreEntryBy: "Who can enter scores",
  scoreEntryWindow: "When players may enter scores",
  voiceEntry: "Whether scores may be dictated",
  scoreApproval: "Who signs off a result",
  attestBy: "How many playing partners must confirm",
  leaderboardVisibility: "Who can see the leaderboard",
  playerAccess: "How players sign in",
  attendanceMode: "Weekly sign-up",
};

export function settingAsHeld(name: keyof TournamentSettings, now: TournamentSettings): string {
  const says: Readonly<Record<keyof TournamentSettings, string>> = {
    teePolicy: TEE_POLICY_LABEL[now.teePolicy],
    scoreEntryBy: SCORE_ENTRY_BY_LABEL[now.scoreEntryBy],
    scoreEntryWindow: SCORE_ENTRY_WINDOW_LABEL[now.scoreEntryWindow],
    voiceEntry: now.voiceEntry ? "Yes" : "No",
    scoreApproval: SCORE_APPROVAL_LABEL[now.scoreApproval],
    attestBy: ATTEST_BY_LABEL[now.attestBy],
    leaderboardVisibility: LEADERBOARD_VISIBILITY_LABEL[now.leaderboardVisibility],
    playerAccess: PLAYER_ACCESS_LABEL[now.playerAccess],
    attendanceMode: ATTENDANCE_MODE_LABEL[now.attendanceMode],
  };
  return `“${says[name]}”`;
}
