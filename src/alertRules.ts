export type Rule = {
  /** Market id. Older versions kept one rule per market and used it as the key. */
  id: string;
  key: string;
  question: string;
  outcome: string;
  threshold: number;
  above: boolean;
  /** When this device saved the rule, in ms. */
  createdAt?: number;
  /** Time of the quote the rule was set against, in ms. */
  baselineAtMs?: number;
  /** The same in seconds, as saved by older versions. */
  baselineAt?: number;
  hit?: number;
  hitPrice?: number;
  seen?: boolean;
};

export type AlertQuote = {
  id: string;
  price: number;
  /** When the price was observed, in ms. A snapshot's time is rounded down to a second. */
  atMs: number;
  /** When this device received a live price, or the last moment a snapshot can describe. */
  seenAt: number;
  live: boolean;
};

const snapshotSpan = 999;
// Snapshots older than this are shown as out of date.
const snapshotLife = 600_000;

export function snapshotQuote(
  id: string,
  price: number,
  at: number,
): AlertQuote {
  const atMs = at * 1000;
  return { id, price, atMs, seenAt: atMs + snapshotSpan, live: false };
}

/**
 * The moment a rule set against this quote starts from. A snapshot covers its
 * whole second, but not the part after the rule was saved. A device clock that
 * runs behind the snapshot cannot tell where that part begins.
 */
export const baselineOf = (quote: AlertQuote, savedAt: number) =>
  quote.live
    ? quote.atMs
    : savedAt > quote.atMs
      ? Math.min(quote.seenAt, savedAt)
      : quote.seenAt;

export const reached = (
  rule: Pick<Rule, "above" | "threshold">,
  price: number,
) => (rule.above ? price >= rule.threshold : price <= rule.threshold);

export function fires(rule: Rule, quote: AlertQuote) {
  if (rule.hit || rule.id !== quote.id || !reached(rule, quote.price))
    return false;
  const baseline = rule.baselineAtMs ?? (rule.baselineAt ?? 0) * 1000;
  const created = rule.createdAt ?? 0;
  // A device clock that runs far ahead must not silence the alert.
  const since = created - baseline <= snapshotLife ? created : 0;
  return quote.atMs >= baseline && quote.seenAt >= since;
}

/** Drops the quotes of markets that no longer have a rule. */
export function forgetUnused(quotes: Map<string, AlertQuote>, rules: Rule[]) {
  for (const id of quotes.keys())
    if (!rules.some((rule) => rule.id === id)) quotes.delete(id);
}
