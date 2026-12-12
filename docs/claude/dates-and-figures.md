# Dates and figures

> Moved out of `CLAUDE.md` on 2026-10-24, verbatim, so that the file every session reads stays short. Read this when your task touches: writing a date/time/amount, or reading money a person typed. Index: `CLAUDE.md`.

**And one cause found by CI and by nothing local, 2026-10-12: the server's Node is not the
browser.** CI runs Node 20; this machine runs Node 24, whose locale data agrees with Chromium's.
A Korean clock time was "PM 1:05" from the server and "오후 1:05" in the browser — on CI only.
`formatClock` in `domain/locale.ts` takes the day-period word from its own table, and
`a-clock-time-is-written-once.test.ts` refuses a bare `toLocaleTimeString` in `src`.
`npx -y node@20 file.cjs` runs anything under CI's Node from here.

**AND THE CLASS IS CLOSED, NOT THE INSTANCE: SINCE 2026-10-13 THE APP WRITES ITS OWN DATES.**
A thin space, a Korean tilde, a British dash and a Korean "PM" were each patched where they
showed. The first run of the suite on Firefox and on Safari's engine then found three more in
one evening — a comma after a British weekday (which redrew the Rounds screen on every load, on
every iPhone), an hour written "1:05" by the server and "01:05" by Firefox, a Japanese range in
another notation. Every one is the same fault: two platforms, two editions of the conventions.

So the conventions are read ONCE, by `scripts/build-date-words.mjs` (which proves its table
against a year of days before writing it), into `src/lib/domain/date-words.data.ts`, and
`date-words.ts` fills a template in. It asks the platform for arithmetic only. Every date the
app writes goes through it — `formatDay`, `formatDayAt`, `formatMonthDayAt`, `formatDayRange`,
`formatClock`, `shortDate`, `clubClockInWords` — and three tests hold that:

- `date-words.test.ts` pins what each country's club reads, typed by hand; refuses a language
  the picker offers and the table does not hold; and refuses any screen that words a date by
  asking the platform (`new Intl.DateTimeFormat(locale…`, `toLocaleDateString`);
- `date-words-are-read.test.ts` swaps the table for one no platform would write, so a caller
  put back to asking the platform FAILS. On the machine the table was read from the platform
  writes the same thing, and a test of values alone cannot tell the two apart;
- `e2e/formats-agree.spec.ts` runs the same functions on both sides, on every engine a round
  drives.

A tag the table does not hold is still the platform's, and can still differ. AMOUNTS are still
the platform's too, and are measured by the same spec: no engine has disagreed about one yet.
To add a language, see `docs/testing.md`.

**AND WHAT THE APP WRITES IN A CLUB'S LANGUAGE, IT MUST READ BACK IN THAT LANGUAGE.** The
formatter was given the club's locale and the reader was not. A German, French or Spanish club's
stake, written "5,00" in its own box by this app, was read back as 500.00, and "1.234,56" as 1.23
— on the skins pot, every side bet, every shared cost and the kitty. Found 2026-10-13 by the
first browser test to start a side bet; measured before the fix, 90 of 392 locale × currency ×
amount combinations read back wrong. `one-currency.test.ts` had held "the parser is the exact
inverse of the formatter, in every currency offered" for months and formatted in en-US every
time: the rule ranged over two axes and the test walked one.

- `minorUnitsFrom(text, currency, locale)` reads which mark is the decimal one off the TEXT (both
  marks: the last; one mark more than once: grouping; one mark once: three digits after it group,
  anything else is the decimal), so the server and every browser read one figure one way. It
  still gives 0 for junk, never NaN — so a caller that must REFUSE a box with no figure in it
  checks for a digit itself (`ContestsClient`), because `Number.isFinite` will never say no.
- `decimalPoint()` in `domain/decimal-text.ts` is the same class for figures that are not money:
  a handicap "12,4" was refused by the entry form and read as SCRATCH by a casual round, and a
  course rating "71,3" was stored as 71.0. Any new reader of a decimal somebody types goes
  through one of the two.
- `figures-are-read-in-every-language.test.ts` walks every language and currency a club can
  choose, from the app's own lists; `e2e/side-bet-named-winner.spec.ts` does it as a German club.

**ANY SCRIPT'S DIGITS ARE FOLDED, AND THE PLATFORM ALWAYS WRITES GREGORIAN AND LATIN (2026-12-10).**
For Canada's French, Spain, Thailand and the UAE with English screens (the international-readiness
design, slices S1 and S2):

- **Typed digits are folded to ASCII in one place**, `plainFigure` (`domain/decimal-text.ts`): every
  Unicode decimal digit (Arabic-Indic, Persian, Thai, Devanagari, full-width), the Arabic decimal and
  thousands marks (U+066B, U+066C), a true minus, and the invisible direction marks are dropped. A
  Roman numeral or a superscript is not a digit and is refused as before. `minorUnitsFrom` and
  `moneyBoxRefusal` call it, so "5" then an Arabic nought is 50.00, never 5.00.
- **The figure is the digits and the marks between them.** `minorUnitsFrom` used to keep every point
  and comma in the text, and the dirham as `ar-AE` writes it ("د.إ.") has two; 17 of 19 amounts read
  back a hundred times too large, and the Danish krone's "kr." did the same. A mark directly before the
  first digit counts (".5") unless a letter stands before it ("Rs.5") or the digits carry their own; a
  mark after the last digit is dropped. Measured over 1,408 tags × 48 currencies × 10 amounts, written
  whole and as the box is filled: 108,218 reads wrong before, 0 after (three-decimal currencies and the
  box's dropped U+2212 minus counted apart: 14,260 dinar reads to 0, the latter is `CurrencyProvider`'s).
- **A three-decimal currency asks the AMOUNT's decimal mark**, from the same format `money` writes:
  en-FR writes 1,5 for a number and "KWD 1.050" for an amount.
- **The platform is always asked for `calendar: "gregory"` and `numberingSystem: "latn"`**:
  `platformOptions` in `locale.ts` for every `Intl.DateTimeFormat` handed a club's tag, `latinDigits` in
  `money-format.ts` for `money`, `wholeMoney` and the decimal mark. A club stored as `th-TH` reads 2026,
  never the Buddhist 2569 (two year systems beside Gregorian date boxes is the off-by-543 confusion,
  so the Buddhist year is deliberately not written); `ar-SA`, `ar-EG` and `fa-IR` read Latin digits.
  Offered tags write the same bytes as before (they were Latin and Gregorian already).
  `the-platform-writes-gregorian-latin.test.ts` holds it, and sweeps the domain for an ask without the
  helpers; `club-clock.ts`, `figure-working.ts` and `round-dates.ts` are on its owed list.
- **Thailand's week starts on Sunday** (`SUNDAY_FIRST_REGIONS`); the UAE's on Monday (Saturday-Sunday
  weekend since 2022). `week-starts-where-the-club-is.test.ts` checks the table against CLDR's week data.

**THE LINES TO CHOOSE (2026-12-11, slice S3).** The picker (`LOCALES`) offers Canada in English (`en-CA`)
and in French (`fr-CA`), New Zealand (`en-NZ`, no longer sharing Australia's line), the United Arab Emirates
in English (`en-AE`) and Thailand (`th-TH`); the currency list (`CURRENCIES`) adds the won (no minor unit,
like the yen), the baht and the dirham. Each line writes its own country's dollar as "$": a Canadian club
had to choose "United States" and read "CA$1,234.50", a New Zealand club "NZD 1,234.50".

- **Thailand's line is read as Gregorian with Latin digits** (`READ_AS` in `build-date-words.mjs`:
  `th-TH-u-ca-gregory-nu-latn`, kept under `th-TH`): Thai month words, the year 2026. Read bare, the
  builder's own proof refuses the line (the table fills the year from the day, the platform writes 2569:
  412 lines, measured). The bare `th` still reaches the platform and is held Gregorian by `platformOptions`.
- **Club settings' currency example is written in the club's locale** (`CurrencyPicker`'s required
  `locale`): it wrote American whatever was chosen beside it.
- `date-words.test.ts` types each new line by hand (days, spans, clocks, money, and a Thai year of days
  with no 2569); `zero-decimal-currency.audit.test.ts` stores a won amount; `formats-agree.spec.ts` names
  the new rows; `e2e/intl-lines-in-club-settings.spec.ts` picks each on Club settings and reads it back.

- **The won is written one way (2026-12-11).** For a China (zh-CN) club in Korean won Node writes the ordinary won sign (U+20A9) and Safari the full-width one (U+FFE6): a hydration mismatch, and `formats-agree.spec.ts` red on webkit. Every text `money-format.ts` gets back from Intl with a currency sign goes through `ordinaryWonSign`, which writes U+FFE6 as U+20A9 and nothing else. The yen is NOT touched: Japan with yen is compared by that spec (every tag against every currency) and agreed on every engine.
