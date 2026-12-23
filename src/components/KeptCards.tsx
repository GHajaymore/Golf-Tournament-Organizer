"use client";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { keptCardWords } from "@/lib/domain/card-write";
import { dateWordsFor, fieldsAt, writeDate } from "@/lib/domain/date-words";
import { DEFAULT_LOCALE } from "@/lib/domain/locale";
import { keptCopiesFor, removeKept, type KeptCopy, type KeptReader } from "@/lib/domain/pending-card";

/** When the club did not take it, on the club's clock: "14:05 on Sat 19 Dec". Null where the record's moment cannot be read. */
function clubTimeOf(at: string, zone: string, locale: string): string | null {
  const words = dateWordsFor(locale) ?? dateWordsFor(DEFAULT_LOCALE);
  const fields = fieldsAt(new Date(at), zone || undefined);
  return words && fields ? `${writeDate(words, "time", fields)} on ${writeDate(words, "weekdayDay", fields)}` : null;
}

/**
 * THE CARDS THE CLUB DID NOT TAKE, KEPT ON THIS PHONE (n13, 23 Dec 2026), above whatever the page draws: the match may be gone,
 * and then no card is drawn for it again. In words and never as cells, which invite a tap. It reads the phone and nothing else:
 * no request, no link, nothing to type in. It is the only copy of those holes, so it goes when the player removes it and at no
 * other time.
 *
 * Drawn after the page is live: the server has no phone to read, so its page and the first one here agree on nothing at all.
 * `reader` is null where nobody is named (a round code not opened yet, a viewer who is not in the field): nothing is listed.
 */
export function KeptCards({ reader, zone, locale }: { reader: KeptReader | null; /** The club's time zone, "" where it has not said. */ zone: string; locale: string }) {
  const [kept, setKept] = useState<KeptCopy[]>([]);
  const [asking, setAsking] = useState<KeptCopy | null>(null);
  const door = reader?.door ?? null;
  const eventId = reader?.eventId ?? "";
  const playerId = reader?.playerId ?? "";
  const stageId = reader?.door === "code" ? reader.stageId : "";
  const readAgain = (): void => {
    const who: KeptReader | null = door === null ? null : door === "code" ? { door, eventId, stageId, playerId } : { door, eventId, playerId };
    try {
      setKept(who ? keptCopiesFor(who, localStorage) : []);
    } catch {
      setKept([]); // A phone that will not be read lists nothing.
    }
  };
  useEffect(() => {
    setAsking(null);
    readAgain();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again when the person or the round is another one, by its ids
  }, [door, eventId, playerId, stageId]);

  const remove = (record: KeptCopy): void => {
    try {
      removeKept(record, localStorage);
    } catch {
      // Still there, and still listed.
    }
    setAsking(null);
    readAgain();
  };

  return (
    <>
      {kept.map((record) => {
        const { match, held } = keptCardWords(record);
        const when = clubTimeOf(record.at, zone, locale);
        const lines = [match, record.words, held, when ? `Not taken by the club at ${when}.` : "", "The club does not have this. Show this screen to the club. It will not be sent again."];
        return (
          <section
            key={[record.at, record.matchId, record.kind, record.holder, record.by.door, record.by.stageId].join("|")}
            aria-label="Not saved: kept on this phone only"
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              minWidth: 0,
              margin: "12px 0",
              padding: "10px 12px",
              borderRadius: "var(--radius-md)",
              background: "color-mix(in srgb, var(--color-warning) 14%, transparent)",
            }}
          >
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.4, fontWeight: 700 }}>
              <Icon name="warning-circle" /> Not saved: kept on this phone only
            </p>
            {lines.filter(Boolean).map((line, i) => (
              <p key={line} style={{ margin: 0, fontSize: 14, lineHeight: 1.5, fontWeight: i === 0 ? 600 : undefined, overflowWrap: "anywhere" }}>
                {line}
              </p>
            ))}
            {asking === record ? (
              <>
                <p role="status" style={{ margin: 0, fontSize: 14, lineHeight: 1.5, fontWeight: 600 }}>
                  Remove this card from this phone? The club does not have it.
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button type="button" className="btn btn-secondary" style={{ minHeight: 44 }} onClick={() => remove(record)}>
                    Remove
                  </button>
                  <button type="button" className="btn btn-primary" style={{ minHeight: 44 }} onClick={() => setAsking(null)}>
                    Keep
                  </button>
                </div>
              </>
            ) : (
              <button type="button" className="btn btn-secondary" style={{ minHeight: 44, alignSelf: "flex-start" }} onClick={() => setAsking(record)}>
                Remove from this phone
              </button>
            )}
          </section>
        );
      })}
    </>
  );
}
