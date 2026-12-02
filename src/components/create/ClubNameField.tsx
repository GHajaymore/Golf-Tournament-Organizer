"use client";
import { ORG_KINDS, orgProfile, type OrgKind } from "@/lib/domain/org-profile";

/**
 * "WHO'S RUNNING THIS?", the club's name and what kind of outfit it is, asked once on the way to a first event.
 *
 * LIFTED, NOT REWRITTEN (R5, commit 1): this is the block `CreateFirstTournament` drew for itself, moved here so the
 * one create component (`CreateEvent`) draws the same words and the same control instead of a second copy. The
 * markup is byte for byte what the picker drew; its render tests are unedited. The caller decides WHETHER to ask
 * (`(first || clubNameRequired) && !organizationNamed`); this draws the question.
 */
export function ClubNameField({
  fid,
  clubNameRequired,
  golfGroup,
  settingsLabel,
  orgName,
  onOrgName,
  kindChoice,
  onKindChoice,
  orgCountry,
  orgNoun,
}: {
  /** The caller's `useId`, so the label points at this input and nothing else on the page. */
  fid: string;
  /** The club-first gate applies: the name is required, and the words say so. */
  clubNameRequired: boolean;
  /** The word for a group of golfers in the club's country. */
  golfGroup: string;
  /** The screen a club's name is changed on, named from its kind (`orgProfile(...).settingsLabel`). */
  settingsLabel: string;
  orgName: string;
  onOrgName: (v: string) => void;
  kindChoice: OrgKind;
  onKindChoice: (v: OrgKind) => void;
  orgCountry: string;
  orgNoun: string;
}) {
  return (
    <div className="field">
      {/* REQUIRED once the club-first gate applies, and optional otherwise. A club is set up once and its
          tournaments are many, so naming it comes before the first one, but the name is collected HERE rather than by
          sending somebody to Club settings and back: typing it satisfies the rule outright, because the organization
          is named on the way through creation. */}
      <label htmlFor={`${fid}-org-name`}>
        Who&rsquo;s running this?{" "}
        <span className="text-muted" style={{ fontWeight: 400 }}>
          {clubNameRequired ? `— your club or ${golfGroup}, set once for every tournament` : `— club, ${golfGroup} or company (optional)`}
        </span>
      </label>
      <input
        id={`${fid}-org-name`}
        className="input"
        value={orgName}
        onChange={(e) => onOrgName(e.target.value)}
        placeholder="e.g. Cedar Dunes Golf Club"
      />
      <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
        {/* TWO READERS OF ONE RULE, AND THEY MUST NOT DISAGREE: the label above and this line both read
            `clubNameRequired`, so the same eyeful never says the field is required and optional at once. */}
        {clubNameRequired
          ? `It goes on every scorecard, the console header and the public leaderboard. Change it later on ${settingsLabel}.`
          : `Leave blank to run it under your own name. You can set this later on ${settingsLabel}.`}
      </p>
      {/* AND WHAT IT IS (2026-09-28). Without this every name typed here became an "outing". Shown once a name is
          typed, because the two are one answer, and worded by the same profiles the settings screen's picker uses. */}
      {orgName.trim() && (
        <fieldset style={{ border: "none", padding: 0, margin: "10px 0 0" }}>
          <legend style={{ fontSize: 13, marginBottom: 6 }}>Which is it?</legend>
          <div className="seg" role="radiogroup" aria-label="What kind of outfit runs it">
            {ORG_KINDS.map((k) => (
              <label key={k} className="seg-opt">
                <input
                  type="radio"
                  name={`${fid}-org-kind`}
                  checked={kindChoice === k}
                  onChange={() => onKindChoice(k)}
                />
                {orgProfile(k, orgCountry, orgNoun).label}
              </label>
            ))}
          </div>
          {/* Said BEFORE the click. Event-first (Cut A, 15 Nov 2026): the members list is never asked for before the
              tournament. It is asked for at the draw, and offered on Entries. */}
          {orgProfile(kindChoice, orgCountry, orgNoun).sharedRoster && (
            <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
              A {orgProfile(kindChoice, orgCountry, orgNoun).noun} keeps a members list. You don&rsquo;t need it yet:
              import it on Entries, or when you make the draw.
            </p>
          )}
        </fieldset>
      )}
    </div>
  );
}
