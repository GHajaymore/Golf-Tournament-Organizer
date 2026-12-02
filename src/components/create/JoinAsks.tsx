import { Icon } from "../Icon";

/**
 * WHAT THEY ASKED LAST TIME, before anything else on the create form (lifted from `CreateFirstTournament`, markup
 * unchanged). Shown whether or not the same-name question comes up again, because the person refreshing this page wants
 * to know where their ask got to, and because the alternative is meeting "you have already asked" as an error the second
 * time they press the button. Never a reason not to carry on: a secretary who reads email on Sunday must not be able to
 * stop somebody running a tournament on Thursday. `asked` is WORDS ("3 hours ago"), worked out on the server.
 */
export function JoinAsks({ asks }: { asks: Array<{ status: string; outfit: string; asked: string }> }) {
  if (asks.length === 0) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {asks.map((ask) => (
        <p key={`${ask.outfit}-${ask.status}`} className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          {ask.status === "pending" ? (
            <>
              <Icon name="clock" /> You asked <b>{ask.outfit}</b> to add you{" "}
              {ask.asked}. No answer yet — you can still set one up of your own below.
            </>
          ) : ask.status === "approved" ? (
            <>
              <Icon name="check" /> <b>{ask.outfit}</b> added you. Their tournaments are in the list above.
            </>
          ) : (
            <>
              <Icon name="x" /> <b>{ask.outfit}</b> said no. Set up your own below, or ask them directly.
            </>
          )}
        </p>
      ))}
    </div>
  );
}
