import { useEffect, useState } from "react";
import { clock, date, relativeTime } from "./market";

export interface QuoteInfo {
  origin: "midpoint" | "trade" | "snapshot" | "sample";
  /** When the price was observed, in seconds. */
  at: number;
  /** The feed behind this price failed to refresh. */
  stale: boolean;
}

const names: Record<QuoteInfo["origin"], string> = {
  midpoint: "Live midpoint",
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
