# Federation handicap plan (P20)

Status: plan only. Nothing here is built, scheduled or promised. No dates. No partnership exists or is implied.
**For the Golf Pro to review before merge**: every rule claim below is to be checked against the Rules of Handicapping.

Consistent with backlog B86 (decided 18 Nov 2026): GHIN has no public API; access is only through licensed
USGA access; the enquiry is drafted and the owner sends it; **nothing is pulled until that enquiry is answered**;
the Low Handicap Index is a committee setting and the default is the current index.

## 1. What TourneyHQ stores and does today

- **The index is typed.** `Member.handicap` / `Player.handicap` hold a Handicap Index; `handicapSource` is
  `"ghin" | "manual" | "none"` (`prisma/schema.prisma`, two models). Manual entry is the primary source for everyone
  (`docs/requirement-course-import.md`, "Handicaps: there is no free source").
- **"None" is not nought.** A blank is stored as `"none"` and the Committee gives strokes for the round
  (`docs/claude/handicaps-and-tees.md`).
- **The club's body is chosen by country** (`src/lib/domain/handicap-body.ts`): GHIN, England Golf, Golf Ireland,
  Golf Canada, Golf Australia, else "your national association". Scotland and Wales have no entry of their own and get the
  fallback. The member's number with that body is stored and worded per body ("GHIN number", "Golf ID").
- **None is connected.** `src/lib/integrations/ghin.ts` is a stub answering "not connected"; the policy, staleness
  rule, roster refusals (`handicap-policy.ts`, `actions/handicap-policy.ts`, `actions/roster.ts`) and the settings
  screen already exist and are exercised on the unconfigured path. A club set to "association only" refuses typed indexes
  (`refuseHandByHand`).
- **From index to strokes**: exact Course Handicap, allowance taken of the exact figure, rounded once with
  `wholeStrokes()`, par difference added after (6.2a, 6.2b; `docs/claude/handicaps-and-tees.md`). A feed supplies
  only the Handicap Index; it never changes this chain.

## 2. What a feed would add, who may write it, what stays manual

- Adds: a current Handicap Index (and, where the federation provides it, the Low Handicap Index and a date of issue) for a
  member looked up by their federation number, with `handicapSource` "ghin" (the association source) and the member's body in `handicapBodyId`.
- Who may write: only the lookup, at entry and again before the draw, under a licence held by the club's body relationship.
  A person never overwrites a federation figure by hand under an association-only policy (already enforced).
- Low Handicap Index: **a committee setting per tournament, default the current index.** Never silently used.
- Stays manual: every country with no licensed route, every guest, every club that has not chosen the policy, and the
  Committee's own figure for a player with no index.
- A federation figure is not a self-asserted one: an unlicensed "portable" identity is never shown as a WHS handicap
  (`docs/requirement-course-import.md`).
- Failure mode: an outage or a refusal falls back to the last stored figure, labelled with its date, never to nought.

## 3. Per country

Citations are search results read on 5 Dec 2026; anything not on a federation's own page is marked UNCONFIRMED.
Terms, fees and contacts change; none of this is advice and nothing was contacted.

| Country / body | What access exists (cited) | What TourneyHQ does today | What a licensed integration would need |
| --- | --- | --- | --- |
| US, GHIN (USGA) | The USGA's own pages (consumer terms, privacy notice) name "Approved Technology Providers", providers with a separate contract with a Regional Association, the USGA or both ([GHIN terms](https://www.usga.org/content/usga/home-page/Handicap-ghin/ghin-terms-of-service.html), [privacy](https://usga.org/content/usga/home-page/Handicap-ghin/ghin-privacy-policy.html)). No public developer documentation found. Vendor blogs say access is for approved applications with their own credentials (secondhand, UNCONFIRMED). Fees and process: UNCONFIRMED. | Manual index; GHIN number stored; stub in `integrations/ghin.ts`. | A contract with the USGA and/or the club's Regional Association; credentials per that contract; consent and security terms; a Security Lead review and a Golf Pro check (B86). Never the GHIN app's login or back end. |
| England, England Golf (CDH) | England Golf says it is the data controller for handicapping, and that ISVs (club-system vendors) sign a licence to reach its platform ([WHS data FAQs](https://www.englandgolf.org/world-handicap-system-data-faqs)). Trade press in 2020 reported a licence fee per club per six months and an initial data transfer; current terms UNCONFIRMED. | Manual; "England Golf membership number (CDH)" stored. | Be accepted as an ISV on England Golf's terms; the club's consent and data-protection basis; clarify whether a tournament tool, not a club-management system, is eligible: UNCONFIRMED. |
| Wales, Wales Golf | Its own body, with its own WHS app and an "Accredited Competitions Software Vendors" page on walesgolf.org (the list loads by script and was not readable; terms UNCONFIRMED). | Manual; national fallback (no Wales entry). | An approach to Wales Golf; an entry for Wales in `HANDICAP_BODIES`. |
| Scotland, Scottish Golf | Scottish Golf runs its own platform and app, and a golfer with a Scottish CDH ID can view the record in the app ([Golf Monthly](https://golfmonthly.com/news/scottish-golf-launches-official-handicap-platform-for-non-members-235396), trade press, UNCONFIRMED). Third-party access terms: UNCONFIRMED (trade press described controversy over its vendor arrangements, 2019 to 2021). | Manual; falls to the national fallback (no Scotland entry). | An approach to Scottish Golf; an entry for Scotland in `HANDICAP_BODIES`. |
| Ireland (and Northern Ireland), Golf Ireland | One body for the island, with iGolf (its handicap offer for golfers without a club) and an app ([App Store listing](https://apps.apple.com/gb/app/golf-ireland/id1525650676); a third-party site says the same, UNCONFIRMED). Cross-border score entry across GB&I exists between the unions' systems ([Golf Monthly](https://www.golfmonthly.com/features/the-game/cross-border-scoring-comes-in-across-great-britain-and-ireland), trade press, UNCONFIRMED). Third-party access: UNCONFIRMED. | Manual; body "Golf Ireland". | An approach to Golf Ireland; terms UNCONFIRMED. |
| Australia, Golf Australia | Golf Australia accredited third-party ("Tier 3") software providers to interface with GOLF Link, per an archived 2019 list ([Golf Australia archive](https://archive.golf.org.au/2021/02/tier-3-companies/)); current state UNCONFIRMED. A vendor's help page describes pulling indexes by GOLF Link number once enabled ([example](https://intercom.help/tournament-management/en/articles/10777789-retrieving-and-updating-handicap-indexes-from-golf-link), vendor page, UNCONFIRMED). A move from GOLF Link to GA CONNECT is mentioned; its current state and integration method are UNCONFIRMED. | Manual; "Golf ID" stored. | Accreditation as a Tier 3 provider; check whether the programme has moved to GA CONNECT first. |
| Canada, Golf Canada | The Score Centre terms say scores may be posted "directly or through the Golf Canada mobile app, member club kiosks, or authorized 3rd party vendors" ([terms](https://www.golfcanada.ca/terms-of-service/), read 5 Dec 2026); Golf Canada removed its public handicap lookup ([notice](https://www.golfcanada.ca/handicap-lookup-removal-from-golf-canada-website/)). A 2016 article named an exclusive technology partner; whether it still applies is UNCONFIRMED. No open API found. | Manual; body "Golf Canada". | A licensed-partner arrangement with Golf Canada; terms UNCONFIRMED. |
| Others (Hong Kong, the Emirates, South Africa, New Zealand, and so on) | Not researched. The in-code panel note says some federations run on GHIN, so the route would be the same USGA contract: UNCONFIRMED per country. | The national fallback; manual. | Per country, only after the first licence exists; never assumed from another country. |

## 4. Order of work if and when a licence exists

1. A licence in writing (the owner's enquiry; the app never contacts a federation).
2. A design review, the Security Lead and the Golf Pro before code (B86). Look-ups at entry and before the draw, source
   label set from the body, last-good figure kept with its date.
3. One country at a time. The existing policy, settings and refusals are reused; the work is inside the integration
   functions (`integrations/ghin.ts` header).
4. Each country's fixtures use invented numbers and `@example.invalid` addresses; no real golfer's record is ever
   committed (public repository).

## 5. Open questions for the owner

- Which licence route first, and through whom (USGA directly, or a Regional Association)?
- Is a tournament tool eligible as an ISV in England, or only club-management systems? Wales Golf publishes "Accredited Competitions Software Vendors" and Golf Ireland's site lists "Licensed Competition Management Software Providers/ Tournament Organisers" (that page answered 404 on 5 Dec), so a competition-software route may exist outside club-management systems: UNCONFIRMED until read.
- Is Low Handicap Index exposed by each federation's feed? It is defined by the WHS Rules of Handicapping (Definitions; Rule 5.7) and used for the cap (5.8), so every WHS body calculates it. Whether a body's licensed feed supplies it: UNCONFIRMED per body.
