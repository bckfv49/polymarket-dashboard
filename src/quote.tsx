import { useEffect, useMemo, useState } from "react";
import { clock, date, relativeTime, type Market } from "./market";
import { useLive, type LiveSource } from "./ws";
import { snapshotQuote, type AlertQuote } from "./alertRules";

export interface QuoteInfo {
  origin: "midpoint" | "book" | "trade" | "snapshot" | "sample";
  /** When the price was observed, in seconds. */
  at: number;
  /** The feed behind this price failed to refresh. */
  stale: boolean;
}

const names: Record<QuoteInfo["origin"], string> = {
  midpoint: "Live midpoint",
  book: "Live order book",
  trade: "Last trade",
  snapshot: "Snapshot",
  sample: "Sample",
};
// Snapshots refresh every two minutes.
const overdue = 600;

function useNow(interval: number) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() / 1000), interval);
    return () => window.clearInterval(timer);
  }, [interval]);
  return now;
}

/** Names the source and age of a price. Its clock re-renders only this line. */
export function QuoteAge({
  quote: { origin, at, stale },
  warning = "Not updating",
}: {
  quote: QuoteInfo;
  warning?: string;
}) {
  const now = Math.max(useNow(5000), at);
  const late = origin === "snapshot" && (stale || now - at > overdue);
  return (
    <span
      className={"quote-age" + (late ? " late" : "")}
      title={`${date(at, true)} ${clock(at)} UTC`}
    >
      {names[origin]} ·{" "}
      {origin === "sample"
        ? date(at, true)
        : now - at < 10
          ? "just now"
          : relativeTime(at, now) + " ago"}
      {late && ` · ${warning}`}
    </span>
  );
}

export interface QuoteFeed {
  market: Market;
  source: LiveSource;
  sample: boolean;
  stale: boolean;
  /** When the overview was read. Markets loaded separately carry their own time. */
  timestamp: number;
}

/** The price on screen, taken from the live book, the last trade or the snapshot. */
export function useQuote({
  market: m,
  source,
  sample,
  stale,
  timestamp,
}: QuoteFeed) {
  const live = useLive(source);
  const mid =
    live.bid !== null &&
    live.ask !== null &&
    live.ask >= live.bid &&
    live.ask - live.bid <= 0.1 + Number.EPSILON
      ? (live.bid + live.ask) / 2
      : null;
  const origin: QuoteInfo["origin"] =
    mid !== null
      ? "midpoint"
      : live.lastPrice !== null
        ? "trade"
        : sample
          ? "sample"
          : "snapshot";
  const bookAt = live.bookEventAtMs ?? live.bookUpdatedAtMs;
  // Each price keeps the times of the feed it came from.
  const [observed, seenAt] =
    origin === "midpoint"
      ? [bookAt, live.bookUpdatedAtMs]
      : origin === "trade"
        ? [live.tradeEventAtMs, live.tradeUpdatedAtMs]
        : [null, null];
  const price = mid ?? live.lastPrice ?? m.probability;
  const snapshotAt = m.asOf ?? timestamp;
  const at = observed === null ? snapshotAt : Math.floor(observed / 1000);
  const info = useMemo<QuoteInfo>(
    () => ({ origin, at, stale }),
    [origin, at, stale],
  );
  const streaming = !!(live.connected && live.bids && live.asks);
  const { bid, ask } = streaming ? live : m;
  const pairAt =
    streaming && bookAt !== null ? Math.floor(bookAt / 1000) : snapshotAt;
  /** The best bid and ask, with a source of their own. */
  const pair = useMemo(
    () => ({
      bid,
      ask,
      info: {
        origin: streaming ? "book" : sample ? "sample" : "snapshot",
        at: pairAt,
        stale,
      } satisfies QuoteInfo,
    }),
    [bid, ask, streaming, sample, pairAt, stale],
  );
  const alert = useMemo<AlertQuote>(
    () =>
      observed === null
        ? snapshotQuote(m.id, price, snapshotAt)
        : {
            id: m.id,
            price,
            atMs: observed,
            seenAt: seenAt ?? observed,
            live: true,
          },
    [m.id, price, observed, snapshotAt, seenAt],
  );
  return { live, price, info, pair, alert };
}
