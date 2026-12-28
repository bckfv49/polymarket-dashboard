import { useMemo, useState } from "react";
import {
  Activity,
  ExternalLink,
  RefreshCw,
  Search,
  Wallet,
  X,
} from "lucide-react";
import { useFlow, type FlowTrade } from "./api";
import {
  clock,
  dollars,
  formatOdds,
  money,
  relativeTime,
  type Market,
  type OddsFormat,
} from "./market";
import { liveFeedUrl, Segments } from "./ui";

const thresholds = [
  [500, "$500+"],
  [1000, "$1K+"],
  [2500, "$2.5K+"],
  [5000, "$5K+"],
  [10000, "$10K+"],
  [25000, "$25K+"],
] as [number, string][];

export function FlowView({
  sample,
  markets,
  oddsFormat,
  onOpenMarket,
  onInspectWallet,
}: {
  sample: boolean;
  markets: Market[];
  oddsFormat: OddsFormat;
  onOpenMarket: (m: Market) => void;
  onInspectWallet: (wallet: string, label?: string) => void;
}) {
  const [minAmount, setMinAmount] = useState(1000);
  const [sideFilter, setSideFilter] = useState<"ALL" | "BUY" | "SELL">("ALL");
  const [query, setQuery] = useState("");
  const flow = useFlow(minAmount, !sample);

  const marketByCondition = useMemo(() => {
    const map = new Map<string, Market>();
    for (const m of markets) {
      if (m.condition) map.set(m.condition.toLowerCase(), m);
    }
    return map;
  }, [markets]);

  const filtered = useMemo(() => {
    const rows = flow.data ?? [];
    const term = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (sideFilter !== "ALL" && row.side !== sideFilter) return false;
      if (!term) return true;
      return (
        row.title.toLowerCase().includes(term) ||
        row.trader.toLowerCase().includes(term) ||
        row.wallet.toLowerCase().includes(term) ||
        row.outcome.toLowerCase().includes(term)
      );
    });
  }, [flow.data, sideFilter, query]);

  const metrics = useMemo(() => {
    const buyUsd = filtered
      .filter((r) => r.side === "BUY")
      .reduce((acc, r) => acc + r.notional, 0);
    const sellUsd = filtered
      .filter((r) => r.side === "SELL")
      .reduce((acc, r) => acc + r.notional, 0);
    const totalUsd = buyUsd + sellUsd;
    const maxFill = filtered.reduce((best, r) => Math.max(best, r.notional), 0);
    const wallets = new Set(filtered.map((r) => r.wallet).filter(Boolean)).size;
    return {
      totalUsd,
      buyPct: totalUsd > 0 ? (buyUsd / totalUsd) * 100 : null,
      maxFill,
      wallets,
    };
  }, [filtered]);

  if (sample) {
    return (
      <section className="panel empty big" role="status">
        <Activity />
        <h2>Live flow unavailable in sample mode</h2>
        <p>Switch to the live feed to see recent large trades.</p>
        <a className="control primary" href={liveFeedUrl()}>
          Return to live feed
        </a>
      </section>
    );
  }

  function localMarket(row: FlowTrade) {
    return marketByCondition.get(row.conditionId.toLowerCase());
  }

  function handleMarketClick(row: FlowTrade) {
    const local = localMarket(row);
    if (local) {
      onOpenMarket(local);
      return;
    }
    if (row.eventSlug) {
      window.open(
        "https://polymarket.com/event/" + encodeURIComponent(row.eventSlug),
        "_blank",
        "noopener,noreferrer",
      );
    }
  }

  const hasFlow = Boolean(flow.data);
  const buyPct = hasFlow ? metrics.buyPct : null;
  return (
    <div className="view-stack">
      <dl className="stats ledger" aria-label="Whale tape summary">
        <div>
          <dt>Tape volume</dt>
          <dd>{hasFlow ? money(metrics.totalUsd) : "—"}</dd>
          <dd className="stat-note">
            {hasFlow
              ? `${filtered.length} ${filtered.length === 1 ? "fill" : "fills"} shown`
              : flow.isError
                ? "Feed unavailable"
                : "Loading trades…"}
          </dd>
        </div>
        <div>
          <dt>Buy vs sell flow</dt>
          <dd className={buyPct === null ? "" : buyPct >= 50 ? "up" : "down"}>
            {buyPct === null ? "—" : buyPct.toFixed(0) + "% buy"}
          </dd>
          {buyPct !== null && (
            <dd className="split-bar" aria-hidden="true">
              <span className="split-buy" style={{ width: buyPct + "%" }} />
            </dd>
          )}
        </div>
        <div>
          <dt>Largest fill</dt>
          <dd>{hasFlow && filtered.length ? money(metrics.maxFill) : "—"}</dd>
          <dd className="stat-note">Minimum {money(minAmount)}</dd>
        </div>
        <div>
          <dt>Active wallets</dt>
          <dd>{hasFlow ? metrics.wallets : "—"}</dd>
          <dd className="stat-note">Unique addresses</dd>
        </div>
      </dl>

      <div className="toolbar">
        <div className="search">
          <Search />
          <input
            aria-label="Filter whale tape"
            placeholder="Market, trader or wallet"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button aria-label="Clear filter" onClick={() => setQuery("")}>
              <X />
            </button>
          )}
        </div>
        <div className="controls">
          <div
            className="categories"
            role="group"
            aria-label="Minimum trade size"
          >
            {thresholds.map(([val, label]) => (
              <button
                key={val}
                aria-pressed={minAmount === val}
                onClick={() => setMinAmount(val)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="tools">
            <Segments<"ALL" | "BUY" | "SELL">
              label="Trade side"
              items={[
                ["ALL", "All"],
                ["BUY", "Buys"],
                ["SELL", "Sells"],
              ]}
              selected={sideFilter}
              select={setSideFilter}
            />
            <button
              className="icon"
              aria-label="Refresh flow"
              title="Refresh flow"
              disabled={flow.isFetching}
              onClick={() => flow.refetch()}
            >
              <RefreshCw className={flow.isFetching ? "spin" : ""} />
            </button>
          </div>
        </div>
      </div>

      {flow.isError && hasFlow && (
        <div className="notice" role="status">
          Showing last available trades.{" "}
          <button disabled={flow.isFetching} onClick={() => flow.refetch()}>
            Retry flow
          </button>
        </div>
      )}

      <section className="table-section" aria-label="Large trade tape">
        {flow.isError && !hasFlow ? (
          <div className="empty big">
            <h2>Unable to load trade flow</h2>
            <button
              className="control"
              disabled={flow.isFetching}
              onClick={() => flow.refetch()}
            >
              Try again
            </button>
          </div>
        ) : flow.isPending ? (
          <div className="skeleton-stack pad" aria-busy="true">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="skeleton-row" />
            ))}
          </div>
        ) : !filtered.length ? (
          <div className="empty big">
            <h2>No matching trades</h2>
            {minAmount === 500 && sideFilter === "ALL" && !query ? (
              <p>Waiting for the next update.</p>
            ) : (
              <button
                className="control"
                onClick={() => {
                  setMinAmount(500);
                  setQuery("");
                  setSideFilter("ALL");
                }}
              >
                Reset filters to $500+
              </button>
            )}
          </div>
        ) : (
          <table className="flow-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Market</th>
                <th>Action</th>
                <th>Price</th>
                <th>Notional</th>
                <th className="hide-sm">Shares</th>
                <th>Trader</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row, idx) => {
                const isLocal = Boolean(localMarket(row));
                const widthPct =
                  metrics.maxFill > 0
                    ? Math.min(100, (row.notional / metrics.maxFill) * 100)
                    : 0;
                return (
                  <tr
                    key={
                      row.timestamp +
                      ":" +
                      row.wallet +
                      ":" +
                      row.notional +
                      ":" +
                      idx
                    }
                  >
                    <td
                      className="mono muted"
                      title={clock(row.timestamp) + " UTC"}
                    >
                      {relativeTime(row.timestamp)}
                    </td>
                    <td className="flow-market">
                      <button
                        className="row-title"
                        disabled={!isLocal && !row.eventSlug}
                        onClick={() => handleMarketClick(row)}
                      >
                        {row.icon ? (
                          <img
                            className="thumb"
                            src={row.icon}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            alt=""
                          />
                        ) : (
                          <span className="thumb fallback">
                            <Activity size={16} />
                          </span>
                        )}
                        <span>
                          {row.title}
                          {!isLocal && row.eventSlug && (
                            <small className="inline-meta">
                              Open on Polymarket <ExternalLink size={11} />
                            </small>
                          )}
                        </span>
                      </button>
                    </td>
                    <td>
                      <span
                        className={
                          "badge " + (row.side === "BUY" ? "up" : "down")
                        }
                      >
                        {row.side === "BUY" ? "Buy" : "Sell"}{" "}
                        {row.outcome || ""}
                      </span>
                    </td>
                    <td className="mono flow-price">
                      {formatOdds(row.price, oddsFormat)}
                    </td>
                    <td
                      className="mono notional-cell"
                      title={dollars(row.notional)}
                    >
                      <div
                        className={
                          "notional-bar " + (row.side === "BUY" ? "up" : "down")
                        }
                        style={{ width: widthPct + "%" }}
                      />
                      <span>{money(row.notional)}</span>
                    </td>
                    <td className="mono hide-sm muted">
                      {row.size.toLocaleString("en-US", {
                        maximumFractionDigits: 0,
                      })}
                    </td>
                    <td>
                      {row.wallet ? (
                        <button
                          className="trader-btn"
                          onClick={() =>
                            onInspectWallet(row.wallet, row.trader)
                          }
                          title={"Inspect wallet " + row.wallet}
                        >
                          <Wallet size={14} />
                          <span>{row.trader}</span>
                        </button>
                      ) : (
                        <span className="muted">{row.trader}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
