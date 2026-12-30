import { memo, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, ExternalLink, Radio, Wallet } from "lucide-react";
import { get, useHolders } from "./api";
import {
  clock,
  date,
  dollars,
  download,
  formatOdds,
  kellyMetrics,
  money,
  pct,
  simulateExecution,
  windowPoints,
  type Market,
  type OddsFormat,
  type Point,
  type Range,
} from "./market";
import { chartPointer, useChartWidth } from "./chartPointer";
import { Change, Segments } from "./ui";
import { QuoteAge, useQuote, type QuoteFeed } from "./quote";
import { useLive, type LiveSource } from "./ws";

type Book = {
  bids: [number, number][];
  asks: [number, number][];
  timestamp: number;
  timestampMs: number;
};

type Trade = {
  timestamp: number;
  price: number;
  size: number;
  side: string;
  outcome: string;
};

const shares = (n: number) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const cents = (n: number) => Number((n * 100).toFixed(2)) + "¢";

function DepthChart({
  bids,
  asks,
}: {
  bids: [number, number][];
  asks: [number, number][];
}) {
  const { ref, width: W } = useChartWidth();
  const [pointerX, setPointerX] = useState<number | null>(null);

  const chart = useMemo(() => {
    if (!bids.length && !asks.length) return null;
    const bidPts: { price: number; cumUsd: number; cumShares: number }[] = [];
    let sumUsd = 0;
    let sumSh = 0;
    for (const [p, s] of bids) {
      sumUsd += p * s;
      sumSh += s;
      bidPts.push({ price: p, cumUsd: sumUsd, cumShares: sumSh });
    }
    const askPts: { price: number; cumUsd: number; cumShares: number }[] = [];
    sumUsd = 0;
    sumSh = 0;
    for (const [p, s] of asks) {
      sumUsd += p * s;
      sumSh += s;
      askPts.push({ price: p, cumUsd: sumUsd, cumShares: sumSh });
    }

    const allPrices = [
      ...bidPts.map((b) => b.price),
      ...askPts.map((a) => a.price),
    ];
    const minP = Math.min(...allPrices);
    const maxP = Math.max(...allPrices);
    const pad = Math.max(0.005, (maxP - minP) * 0.06);
    const lo = Math.max(0, minP - pad);
    const hi = Math.min(1, maxP + pad);
    const peakUsd = Math.max(
      bidPts.at(-1)?.cumUsd ?? 0,
      askPts.at(-1)?.cumUsd ?? 0,
    );
    const scaleUsd = Math.max(peakUsd, 1);

    const H = 120;
    const padB = 20;
    const plotH = H - padB;
    const x = (p: number) =>
      hi === lo ? W / 2 : ((p - lo) / (hi - lo)) * (W - 8) + 4;
    const y = (u: number) => 8 + (1 - u / scaleUsd) * (plotH - 12);

    const buildStep = (
      levels: { price: number; cumUsd: number }[],
      edge: number,
    ) => {
      if (!levels.length) return { line: "", area: "" };
      const start = x(levels[0].price).toFixed(1);
      let line = `M${start} ${plotH}`;
      for (const level of levels) {
        line += `H${x(level.price).toFixed(1)}V${y(level.cumUsd).toFixed(1)}`;
      }
      line += `H${edge}`;
      return { line, area: line + `V${plotH}Z` };
    };

    const bidPath = buildStep(bidPts, 4);
    const askPath = buildStep(askPts, W - 4);
    const mid =
      bids.length && asks.length ? (bids[0][0] + asks[0][0]) / 2 : null;

    return {
      W,
      H,
      plotH,
      lo,
      hi,
      peakUsd,
      mid,
      x,
      levels: [
        ...bidPts.map((pt) => ({ ...pt, x: x(pt.price), side: "bid" })),
        ...askPts.map((pt) => ({ ...pt, x: x(pt.price), side: "ask" })),
      ],
      bidPath,
      askPath,
    };
  }, [bids, asks, W]);

  if (!chart) return null;
  const hover =
    pointerX === null
      ? null
      : chart.levels.findLast((level) =>
          level.side === "bid" ? pointerX <= level.x : pointerX >= level.x,
        );

  return (
    <div className="depth-chart">
      <svg
        ref={ref}
        {...chartPointer(setPointerX)}
        viewBox={`0 0 ${chart.W} ${chart.H}`}
        aria-label="Cumulative order book depth"
      >
        <line
          x1="0"
          x2={chart.W}
          y1={chart.plotH}
          y2={chart.plotH}
          className="gridline"
        />
        {chart.mid !== null && (
          <line
            x1={chart.x(chart.mid)}
            x2={chart.x(chart.mid)}
            y1="4"
            y2={chart.plotH}
            stroke="var(--muted)"
            strokeDasharray="2 3"
          />
        )}
        {chart.bidPath.area && (
          <>
            <path d={chart.bidPath.area} fill="var(--up)" fillOpacity="0.14" />
            <path
              d={chart.bidPath.line}
              fill="none"
              stroke="var(--up)"
              strokeWidth="1.6"
            />
          </>
        )}
        {chart.askPath.area && (
          <>
            <path
              d={chart.askPath.area}
              fill="var(--down)"
              fillOpacity="0.14"
            />
            <path
              d={chart.askPath.line}
              fill="none"
              stroke="var(--down)"
              strokeWidth="1.6"
            />
          </>
        )}
        {hover && pointerX !== null && (
          <line
            x1={pointerX}
            x2={pointerX}
            y1="4"
            y2={chart.plotH}
            stroke="var(--text)"
            strokeOpacity="0.4"
          />
        )}
        <text x="4" y={chart.H - 4} textAnchor="start">
          {cents(chart.lo)}
        </text>
        {chart.mid !== null &&
          chart.x(chart.mid) > 84 &&
          chart.x(chart.mid) < W - 84 && (
            <text x={chart.x(chart.mid)} y={chart.H - 4} textAnchor="middle">
              Mid {cents(chart.mid)}
            </text>
          )}
        <text x={chart.W - 4} y={chart.H - 4} textAnchor="end">
          {cents(chart.hi)}
        </text>
      </svg>
      <div className="depth-caption">
        {hover ? (
          <span>
            <b className={hover.side === "bid" ? "up" : "down"}>
              {hover.side === "bid" ? "Bid" : "Ask"} {cents(hover.price)}
            </b>{" "}
            · Cumulative {money(hover.cumUsd)} ({shares(hover.cumShares)}{" "}
            shares)
          </span>
        ) : (
          <span>
            Cumulative liquidity curve · Peak depth {money(chart.peakUsd)}
          </span>
        )}
      </div>
    </div>
  );
}

function Depth({
  id,
  label,
  source,
  paused = false,
}: {
  id: string;
  label: string;
  source: LiveSource;
  paused?: boolean;
}) {
  const live = useLive(source);
  const streamingBook = !!(live.connected && live.bids && live.asks);
  const needsBook = !paused && !streamingBook;
  const snapshot = useQuery({
    // Switching sources detaches the old query and cancels any in-flight snapshot.
    queryKey: ["book", id, needsBook],
    queryFn: async ({ signal }) => {
      const book = await get<Book>("/" + id + "/book", signal);
      signal.throwIfAborted();
      if (book.timestampMs < source.floor())
        throw new Error("Order book is older than the last one shown");
      source.advanceFloor(book.timestampMs);
      return book;
    },
    enabled: needsBook,
    gcTime: 0,
    refetchInterval: needsBook ? 15000 : false,
  });
  const { isError, isFetching, refetch } = snapshot;
  const data = snapshot.isFetchedAfterMount ? snapshot.data : undefined;
  const [simSide, setSimSide] = useState<"buy" | "sell">("buy");
  const [amounts, setAmounts] = useState({ buy: "2500", sell: "2500" });
  const buying = simSide === "buy";
  const amount = amounts[simSide];
  const setAmount = (value: string) =>
    setAmounts({ ...amounts, [simSide]: value });
  const size = Number(amount);
  const validAmount = size >= 10 && size <= 1_000_000;

  const bids = live.bids ?? data?.bids;
  const asks = live.asks ?? data?.asks;
  const stamp = live.bids
    ? (live.bookEventAtMs ?? live.bookUpdatedAtMs ?? 0) / 1000
    : (data?.timestamp ?? 0);

  const totals = useMemo(() => {
    const bList = bids ?? [];
    const aList = asks ?? [];
    const bidUsd = bList.reduce((acc, [p, s]) => acc + p * s, 0);
    const askUsd = aList.reduce((acc, [p, s]) => acc + p * s, 0);
    const totalUsd = bidUsd + askUsd;
    return {
      bidUsd,
      askUsd,
      bidPct: totalUsd > 0 ? (bidUsd / totalUsd) * 100 : 50,
    };
  }, [bids, asks]);

  const sim = useMemo(() => {
    const levels = simSide === "buy" ? (asks ?? []) : (bids ?? []);
    return validAmount ? simulateExecution(levels, size, simSide) : null;
  }, [bids, asks, simSide, size, validAmount]);

  if (isError && !streamingBook && !data?.bids.length && !data?.asks.length)
    return (
      <button
        className="control"
        disabled={isFetching}
        onClick={() => refetch()}
      >
        Retry order book
      </button>
    );
  if (!bids && !asks)
    return (
      <div className="skeleton-stack" aria-busy="true">
        <div className="skeleton-row" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );

  const bidRows = bids ?? [];
  const askRows = asks ?? [];
  if (!bidRows.length && !askRows.length)
    return <p role="status">No orders in the book</p>;
  const maxCum = Math.max(
    1,
    bidRows.reduce((s, [, sz]) => s + sz, 0),
    askRows.reduce((s, [, sz]) => s + sz, 0),
  );

  return (
    <>
      <div className="book-header">
        <p>
          {label} ·{" "}
          {!bidRows.length || !askRows.length
            ? "One or both sides empty"
            : askRows[0][0] < bidRows[0][0]
              ? "Crossed book"
              : "Spread " + cents(askRows[0][0] - bidRows[0][0])}{" "}
          {stamp > 0 && "· " + clock(stamp) + " UTC"}
          {live.bids && (
            <span className="ws-pill" title="Live CLOB WebSocket feed">
              <Radio size={12} /> Stream
            </span>
          )}
        </p>
        {isError && !live.bids && (
          <p role="status">
            Last available order book.{" "}
            <button
              className="inline-link"
              disabled={isFetching}
              onClick={() => refetch()}
            >
              Retry order book
            </button>
          </p>
        )}
        <div className="imbalance" aria-label="Order book liquidity balance">
          <span className="up mono">
            Bids {money(totals.bidUsd)} ({totals.bidPct.toFixed(0)}%)
          </span>
          <div className="split-bar">
            <span
              className="split-buy"
              style={{ width: totals.bidPct + "%" }}
            />
          </div>
          <span className="down mono">
            Asks {money(totals.askUsd)} ({100 - Math.round(totals.bidPct)}%)
          </span>
        </div>
      </div>

      <DepthChart bids={bidRows} asks={askRows} />

      <div className="sim-box">
        <div className="sim-controls">
          <span className="sim-title">Slippage simulator</span>
          <Segments<"buy" | "sell">
            label="Simulated side"
            items={[
              ["buy", "Buy " + label],
              ["sell", "Sell " + label],
            ]}
            selected={simSide}
            select={setSimSide}
          />
          <div className="sim-presets">
            {[500, 2500, 10000, 25000].map((v) => (
              <button
                key={v}
                aria-pressed={size === v}
                onClick={() => setAmount(String(v))}
              >
                {buying ? money(v) : `${shares(v)} shares`}
              </button>
            ))}
          </div>
          <label className="sim-input">
            <span>{buying ? "$" : "Shares"}</span>
            <input
              type="number"
              min={10}
              max={1000000}
              step="any"
              aria-label={
                buying
                  ? "Simulated order size in USD"
                  : "Simulated order size in shares"
              }
              value={amount}
              aria-invalid={!validAmount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
        </div>
        {sim ? (
          <dl className="sim-readout">
            <div>
              <dt>Avg fill (VWAP)</dt>
              <dd className="mono">{cents(sim.avgPrice)}</dd>
            </div>
            <div>
              <dt>Price impact</dt>
              <dd
                className={
                  "mono " +
                  (sim.impactPp >= 2 ? "down" : sim.impactPp > 0 ? "" : "up")
                }
              >
                {sim.impactPp > 0 && (buying ? "+" : "−")}
                {sim.impactPp}¢ ({sim.levelsConsumed} lvls)
              </dd>
            </div>
            <div>
              <dt>{buying ? "Est. shares" : "Shares sold"}</dt>
              <dd className="mono">{shares(sim.filledShares)}</dd>
            </div>
            <div>
              <dt>{buying ? "Max payout / ROI" : "Est. proceeds"}</dt>
              <dd className="mono up">
                {buying
                  ? `${money(sim.maxPayout)} (+${sim.roiPct}%)`
                  : dollars(sim.filledUsd)}
              </dd>
            </div>
          </dl>
        ) : (
          <p className="muted">
            {validAmount
              ? buying
                ? "No visible asks to buy from."
                : "No visible bids to sell into."
              : buying
                ? "Enter an amount from $10 to $1,000,000."
                : "Enter 10 to 1,000,000 shares."}
          </p>
        )}
        {sim && sim.unfilledUsd > 0 && (
          <p className="sim-warn">
            Visible orders fill {dollars(sim.filledUsd)}.{" "}
            {dollars(sim.unfilledUsd)} exceeds visible depth.
          </p>
        )}
        {sim && sim.unfilledShares > 0 && (
          <p className="sim-warn">
            Visible bids cover {shares(sim.filledShares)} shares.{" "}
            {shares(sim.unfilledShares)} shares remain unsold.
          </p>
        )}
      </div>

      <div className="depth">
        {[bidRows, askRows].map((side, i) => {
          let running = 0;
          let value = 0;
          return (
            <table key={i}>
              <thead>
                <tr>
                  <th>{i ? "Ask" : "Bid"}</th>
                  <th>Shares</th>
                  <th className="hide-sm">Value</th>
                  <th>Total value</th>
                </tr>
              </thead>
              <tbody>
                {side.map(([p, s]) => {
                  running += s;
                  value += p * s;
                  return (
                    <tr key={p}>
                      <td className={i ? "down" : "up"}>
                        <div
                          style={{
                            width:
                              Math.min(100, (running / maxCum) * 100) + "%",
                          }}
                        />
                        {cents(p)}
                      </td>
                      <td>{shares(s)}</td>
                      <td className="hide-sm muted">{money(p * s)}</td>
                      <td title={dollars(value)}>{money(value)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          );
        })}
      </div>
    </>
  );
}

const Trades = memo(function Trades({
  market,
  paused = false,
}: {
  market: Market;
  paused?: boolean;
}) {
  const {
    id,
    outcomes: [first, second],
  } = market;
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ["trades", id],
    queryFn: ({ signal }) => get<Trade[]>("/" + id + "/trades", signal),
    enabled: !paused,
    refetchInterval: paused ? false : 15000,
  });
  const stats = useMemo(() => {
    let total = 0;
    let towardFirst = 0;
    let towardSecond = 0;
    for (const { side, outcome, price, size } of data ?? []) {
      const usd = price * size;
      total += usd;
      if (
        (side === "BUY" && outcome === first) ||
        (side === "SELL" && outcome === second)
      ) {
        towardFirst += usd;
      } else if (
        (side === "BUY" && outcome === second) ||
        (side === "SELL" && outcome === first)
      ) {
        towardSecond += usd;
      }
    }
    const directional = towardFirst + towardSecond;
    return {
      total,
      firstPct: directional > 0 ? (towardFirst / directional) * 100 : null,
    };
  }, [data, first, second]);

  if (isError && !data?.length)
    return (
      <p role="status">
        Could not load trades.{" "}
        <button
          className="control"
          disabled={isFetching}
          onClick={() => refetch()}
        >
          Retry trades
        </button>
      </p>
    );
  if (!data)
    return (
      <div className="skeleton-stack" aria-busy="true">
        <div className="skeleton-row" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );
  if (!data.length) return <p>No recent trades</p>;
  return (
    <>
      {isError && (
        <p role="status">
          Last available trades.{" "}
          <button
            className="inline-link"
            disabled={isFetching}
            onClick={() => refetch()}
          >
            Retry trades
          </button>
        </p>
      )}
      <div className="imbalance">
        {stats.firstPct !== null && (
          <>
            <span className="up mono">
              {stats.firstPct.toFixed(0)}% toward {first}
            </span>
            <div className="split-bar">
              <span
                className="split-buy"
                style={{ width: stats.firstPct + "%" }}
              />
            </div>
          </>
        )}
        <span className="muted mono">
          {data.length} {data.length === 1 ? "fill" : "fills"} ·{" "}
          {money(stats.total)}
        </span>
      </div>
      <div
        className="scroll"
        tabIndex={0}
        role="region"
        aria-label="Recent trades"
      >
        <table className="trades-table">
          <thead>
            <tr>
              <th>Time (UTC)</th>
              <th>Side</th>
              <th>Outcome</th>
              <th>Price</th>
              <th>Notional</th>
              <th className="hide-sm">Shares</th>
            </tr>
          </thead>
          <tbody>
            {data.map((t, i) => {
              const notional = t.price * t.size;
              return (
                <tr key={i} className={notional >= 1000 ? "whale-row" : ""}>
                  <td>
                    {date(t.timestamp)} {clock(t.timestamp)}
                  </td>
                  <td className={t.side === "BUY" ? "up" : "down"}>{t.side}</td>
                  <td>{t.outcome}</td>
                  <td>{cents(t.price)}</td>
                  <td title={dollars(notional)}>{money(notional)}</td>
                  <td className="hide-sm muted">{shares(t.size)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
});

const Holders = memo(function Holders({
  market,
  onInspectWallet,
}: {
  market: Market;
  onInspectWallet?: (wallet: string, label?: string) => void;
}) {
  const { data, isPending, isError, refetch } = useHolders(market.id, true);
  if (isError)
    return (
      <button className="control" onClick={() => refetch()}>
        Retry holders
      </button>
    );
  if (isPending)
    return (
      <div className="skeleton-stack" aria-busy="true">
        <div className="skeleton-row" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );

  const yesRows = data?.yes ?? [];
  const noRows = data?.no ?? [];
  const yesTotal = yesRows.reduce((s, h) => s + h.amount, 0);
  const noTotal = noRows.reduce((s, h) => s + h.amount, 0);
  const sum = yesTotal + noTotal;
  const yesPct = sum > 0 ? (yesTotal / sum) * 100 : 50;

  const sideStats = (rows: typeof yesRows) => {
    const priced = rows.filter((r) => r.avgPrice != null && r.avgPrice > 0);
    const totalW = priced.reduce((acc, r) => acc + r.amount, 0);
    const avgEntry =
      totalW > 0
        ? priced.reduce((acc, r) => acc + r.amount * r.avgPrice!, 0) / totalW
        : null;
    const totalPnl = rows.reduce((acc, r) => acc + (r.totalPnl ?? 0), 0);
    const hasPnl = rows.some((r) => r.totalPnl != null);
    return { avgEntry, totalPnl, hasPnl };
  };
  const yesStat = sideStats(yesRows);
  const noStat = sideStats(noRows);

  return (
    <>
      <div className="holders-summary">
        <div className="holders-chips">
          {data?.openInterest != null && (
            <div className="oi-chip">
              <span className="muted">Open interest</span>
              <strong className="mono">{money(data.openInterest)}</strong>
            </div>
          )}
          {yesStat.avgEntry !== null && (
            <div className="oi-chip">
              <span className="muted">{market.outcomes[0]} whale avg</span>
              <strong className="mono">{cents(yesStat.avgEntry)}</strong>
              {yesStat.hasPnl && (
                <span
                  className={"mono " + (yesStat.totalPnl >= 0 ? "up" : "down")}
                >
                  ({yesStat.totalPnl > 0 ? "+" : ""}
                  {money(yesStat.totalPnl)})
                </span>
              )}
            </div>
          )}
          {noStat.avgEntry !== null && (
            <div className="oi-chip">
              <span className="muted">{market.outcomes[1]} whale avg</span>
              <strong className="mono">{cents(noStat.avgEntry)}</strong>
              {noStat.hasPnl && (
                <span
                  className={"mono " + (noStat.totalPnl >= 0 ? "up" : "down")}
                >
                  ({noStat.totalPnl > 0 ? "+" : ""}
                  {money(noStat.totalPnl)})
                </span>
              )}
            </div>
          )}
        </div>
        {sum > 0 ? (
          <div
            className="imbalance"
            title="Share of tokens held by listed holders"
          >
            <span className="up mono">
              {market.outcomes[0]} · {yesPct.toFixed(0)}%
            </span>
            <div className="split-bar">
              <span className="split-buy" style={{ width: yesPct + "%" }} />
            </div>
            <span className="down mono">
              {market.outcomes[1]} · {100 - Math.round(yesPct)}%
            </span>
          </div>
        ) : (
          <p role="status">No holder data available</p>
        )}
      </div>
      {sum > 0 && (
        <div className="depth holders">
          {[
            { label: market.outcomes[0], rows: yesRows, tone: "up" },
            { label: market.outcomes[1], rows: noRows, tone: "down" },
          ].map((side) => {
            const maxSh = Math.max(1, ...side.rows.map((r) => r.amount));
            return (
              <table key={side.label}>
                <thead>
                  <tr>
                    <th>{side.label} holder</th>
                    <th>Shares</th>
                    <th className="hide-sm">Entry</th>
                    <th className="hide-sm">PnL</th>
                  </tr>
                </thead>
                <tbody>
                  {side.rows.map((h) => (
                    <tr key={h.wallet}>
                      <td className={side.tone}>
                        <div
                          style={{
                            width:
                              Math.min(100, (h.amount / maxSh) * 100) + "%",
                          }}
                        />
                        {onInspectWallet ? (
                          <button
                            className="holder-btn"
                            onClick={() => onInspectWallet(h.wallet, h.name)}
                            title={"Open profile " + h.wallet}
                          >
                            <Wallet size={13} />
                            <span>{h.name}</span>
                          </button>
                        ) : (
                          h.name
                        )}
                      </td>
                      <td>{shares(h.amount)}</td>
                      <td className="hide-sm muted">
                        {h.avgPrice != null && h.avgPrice > 0
                          ? cents(h.avgPrice)
                          : "—"}
                      </td>
                      <td
                        className={
                          "hide-sm " +
                          (h.totalPnl != null
                            ? h.totalPnl > 0
                              ? "up"
                              : h.totalPnl < 0
                                ? "down"
                                : "muted"
                            : "muted")
                        }
                      >
                        {h.totalPnl != null
                          ? (h.totalPnl > 0 ? "+" : "") + money(h.totalPnl)
                          : "—"}
                      </td>
                    </tr>
                  ))}
                  {!side.rows.length && (
                    <tr>
                      <td colSpan={4} className="muted">
                        No holders reported
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            );
          })}
        </div>
      )}
    </>
  );
});

function Calculator({
  feed,
  oddsFormat,
}: {
  feed: QuoteFeed;
  oddsFormat: OddsFormat;
}) {
  const { market } = feed;
  const { price, info, pair } = useQuote(feed);
  const [estimate, setEstimate] = useState<number>();
  const fairPct =
    estimate ?? Math.min(99.9, Math.max(0.1, Number((price * 100).toFixed(2))));
  const [amount, setAmount] = useState("1000");
  const bankroll = Number(amount);
  const validAmount = bankroll >= 10 && bankroll <= 10000000;

  const inputs = (
    <div className="calc-inputs">
      <label className="calc-field">
        <span>
          Your fair probability for {market.outcomes[0]}:{" "}
          <strong className="mono">
            {estimate === undefined ? "Not set" : `${estimate}%`}
          </strong>
        </span>
        <input
          type="range"
          min={0.1}
          max={99.9}
          step={0.01}
          aria-valuetext={
            estimate === undefined
              ? `Not set. Market reference ${fairPct}%`
              : `${fairPct}%`
          }
          value={fairPct}
          onChange={(e) => setEstimate(Number(e.target.value))}
        />
        <div className="calc-hints mono muted">
          <span>Market: {pct(price, 1)}</span>
          <span>Decimal: {formatOdds(price, "dec")}</span>
          <span>US: {formatOdds(price, "us")}</span>
          <QuoteAge quote={info} />
        </div>
      </label>
      <label className="calc-bank">
        <span>Bankroll (USD)</span>
        <input
          type="number"
          min={10}
          max={10000000}
          step="any"
          value={amount}
          aria-invalid={!validAmount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
    </div>
  );
  if (estimate === undefined)
    return (
      <div className="calc">
        {inputs}
        <p role="status" className="calc-note">
          Set your own probability to see a signal
        </p>
      </div>
    );

  const { bid, ask } = pair;
  const fair = Number((estimate / 100).toFixed(4));
  const calc = kellyMetrics({ bid, ask }, fair, bankroll);
  const { side, entryPrice } = calc;
  const winProb = side === "Yes" ? fair : 1 - fair;
  const expectedReturn = entryPrice === null ? 0 : winProb / entryPrice - 1;

  return (
    <div className="calc">
      {inputs}
      <p className="calc-note calc-source">
        Bid {bid == null ? "—" : cents(bid)} · Ask{" "}
        {ask == null ? "—" : cents(ask)} ·{" "}
        <QuoteAge
          quote={pair.info}
          warning="These prices may be out of date, so treat the signal with care"
        />
      </p>
      {(calc.yesPrice === null || calc.noPrice === null) && (
        <p role="status" className="calc-note">
          {calc.crossed
            ? "Calculation unavailable. The best bid is above the best ask, so this quote is unreliable."
            : calc.yesPrice === null && calc.noPrice === null
              ? "Calculation unavailable for both outcomes. No valid bid or ask."
              : calc.yesPrice === null
                ? `${market.outcomes[0]} calculation unavailable. No valid ask.`
                : `${market.outcomes[1]} calculation unavailable. No valid bid.`}
        </p>
      )}
      <dl className="calc-summary">
        <div>
          <dt>Implied signal</dt>
          <dd className={entryPrice === null ? "muted" : "up"}>
            {entryPrice === null
              ? side
              : "Buy " + market.outcomes[side === "Yes" ? 0 : 1]}
          </dd>
        </div>
        <div>
          <dt>Entry price</dt>
          <dd className="mono">
            {entryPrice === null ? "—" : cents(entryPrice)}
            {entryPrice !== null &&
              oddsFormat !== "cents" &&
              ` (${formatOdds(entryPrice, oddsFormat)})`}
          </dd>
        </div>
        <div>
          <dt>Estimated edge</dt>
          <dd className={"mono " + (calc.edgePp > 0 ? "up" : "muted")}>
            {side === "Unavailable" ? "—" : `+${calc.edgePp} pp`}
          </dd>
        </div>
        <div>
          <dt>Expected value</dt>
          <dd className={"mono " + (calc.evPct > 0 ? "up" : "muted")}>
            {side === "Unavailable"
              ? "—"
              : `${calc.evPct > 0 ? "+" : ""}${calc.evPct}%`}
          </dd>
        </div>
      </dl>

      {validAmount ? (
        <div
          className="scroll"
          role="region"
          tabIndex={0}
          aria-label="Kelly allocations"
        >
          <table className="compact-table">
            <thead>
              <tr>
                <th>Kelly tier</th>
                <th>Allocation</th>
                <th>Stake</th>
                <th>Est. EV ($)</th>
                <th>Max win</th>
              </tr>
            </thead>
            <tbody>
              {[
                {
                  name: "Quarter Kelly",
                  pctVal: calc.quarterKellyPct,
                  stake: calc.stakeQuarter,
                },
                {
                  name: "Half Kelly (balanced)",
                  pctVal: calc.halfKellyPct,
                  stake: calc.stakeHalf,
                },
                {
                  name: "Full Kelly",
                  pctVal: calc.fullKellyPct,
                  stake: calc.stakeFull,
                },
              ].map((tier) => {
                const evDollar = tier.stake * expectedReturn;
                const maxWin =
                  entryPrice !== null
                    ? tier.stake * ((1 - entryPrice) / entryPrice)
                    : 0;
                return (
                  <tr key={tier.name}>
                    <td>{tier.name}</td>
                    <td className="mono">{tier.pctVal}%</td>
                    <td className="mono">{dollars(tier.stake)}</td>
                    <td className={"mono " + (evDollar > 0 ? "up" : "muted")}>
                      {evDollar > 0 ? "+" : ""}
                      {dollars(evDollar)}
                    </td>
                    <td className="mono">{dollars(maxWin)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p role="status">Enter a bankroll from $10 to $10,000,000.</p>
      )}
      <p className="calc-note">
        {market.outcomes[0]} uses its best ask. {market.outcomes[1]} uses 1 −
        the best bid for {market.outcomes[0]}. Fees and slippage are excluded.
      </p>
    </div>
  );
}

const Prices = memo(function Prices({
  market,
  rows,
}: {
  market: Market;
  rows: Point[];
}) {
  if (!rows.length)
    return <p role="status">No price points for this period.</p>;
  const exportPrices = () =>
    download("history-" + market.id, [
      ["UTC", market.outcomes[0] + " probability"],
      ...rows.map(([t, p]) => [new Date(t * 1000).toISOString(), p]),
    ]);
  return (
    <>
      <button className="control" onClick={exportPrices}>
        <Download />
        Export {rows.length} points
      </button>
      <div
        className="scroll"
        tabIndex={0}
        role="region"
        aria-label="Historical prices"
      >
        <table>
          <thead>
            <tr>
              <th>Timestamp (UTC)</th>
              <th>{market.outcomes[0]} probability</th>
            </tr>
          </thead>
          <tbody>
            {rows.toReversed().map(([t, p]) => (
              <tr key={t}>
                <td>
                  {date(t, true)} {clock(t)}
                </td>
                <td>{pct(p, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
});

export const Details = memo(function Details({
  feed,
  points,
  related,
  choose,
  range,
  paused = false,
  oddsFormat = "pct",
  onInspectWallet,
}: {
  feed: QuoteFeed;
  points: Point[];
  related: Market[];
  choose: (market: Market) => void;
  range: Range;
  paused?: boolean;
  oddsFormat?: OddsFormat;
  onInspectWallet?: (wallet: string, label?: string) => void;
}) {
  const { market: m, source, sample } = feed;
  const rows = useMemo(
    () => windowPoints(points, range, points.at(-1)?.[0] ?? 0),
    [points, range],
  );
  const { low, high } = useMemo(() => {
    if (!rows.length) return { low: null, high: null };
    let lo = Infinity;
    let hi = -Infinity;
    for (const [, p] of rows) {
      if (p < lo) lo = p;
      if (p > hi) hi = p;
    }
    return { low: lo, high: hi };
  }, [rows]);
  function periodQuote(price: number) {
    return oddsFormat === "pct" ? pct(price, 2) : formatOdds(price, oddsFormat);
  }
  const tabs = sample
    ? ["Prices", "Calculator", "Rules"]
    : ["Order book", "Trades", "Holders", "Calculator", "Prices", "Rules"];
  if (related.length) tabs.push("Related");
  const [active, setActive] = useState(tabs[0]);
  const tab = tabs.includes(active) ? active : tabs[0];
  return (
    <div className="details">
      <dl>
        {[
          ["1h change", <Change n={m.change1h ?? null} />],
          ["24h change", <Change n={m.change24h} />],
          ["7d change", <Change n={m.change7d} />],
          ["Period low", low !== null ? periodQuote(low) : "—"],
          ["Period high", high !== null ? periodQuote(high) : "—"],
          ["Liquidity", dollars(m.liquidity)],
          ["24h volume", dollars(m.volume24h)],
        ].map(([label, value]) => (
          <div key={String(label)}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div
        className="tabs"
        role="group"
        aria-label="Market sections"
        onKeyDown={(e) => {
          if (
            !(e.target instanceof HTMLButtonElement) ||
            e.altKey ||
            e.ctrlKey ||
            e.metaKey
          )
            return;
          const buttons = e.currentTarget.querySelectorAll("button");
          const i = Array.from(buttons).indexOf(e.target);
          let next;
          if (e.key === "ArrowLeft")
            next = (i + buttons.length - 1) % buttons.length;
          else if (e.key === "ArrowRight") next = (i + 1) % buttons.length;
          else if (e.key === "Home") next = 0;
          else if (e.key === "End") next = buttons.length - 1;
          else return;
          e.preventDefault();
          buttons[next].focus({ preventScroll: true });
          buttons[next].click();
        }}
      >
        {tabs.map((name) => (
          <button
            key={name}
            onClick={(e) => {
              setActive(name);
              e.currentTarget.scrollIntoView({
                block: "nearest",
                inline: "nearest",
              });
            }}
            aria-pressed={name === tab}
          >
            {name}
          </button>
        ))}
        {m.event && (
          <a
            href={"https://polymarket.com/event/" + encodeURIComponent(m.event)}
            target="_blank"
            rel="noreferrer"
            aria-label="Open on Polymarket"
          >
            <span>Polymarket</span>
            <ExternalLink />
          </a>
        )}
      </div>
      <div key={tab} className="tab-content tab-stage">
        {tab === "Order book" && (
          <Depth
            id={m.id}
            label={m.outcomes[0]}
            source={source}
            paused={paused}
          />
        )}
        {tab === "Trades" && <Trades market={m} paused={paused} />}
        {tab === "Holders" && (
          <Holders market={m} onInspectWallet={onInspectWallet} />
        )}
        {tab === "Calculator" && (
          <Calculator key={m.id} feed={feed} oddsFormat={oddsFormat} />
        )}
        {tab === "Prices" && <Prices market={m} rows={rows} />}
        {tab === "Related" && (
          <div className="picker-list">
            {related.map((row) => (
              <button key={row.id} onClick={() => choose(row)}>
                <span>
                  {row.question}
                  <small>
                    {row.outcomes[0]} · {dollars(row.volume24h)} traded in 24h
                  </small>
                </span>
                <b>{formatOdds(row.probability, oddsFormat)}</b>
              </button>
            ))}
          </div>
        )}
        {tab === "Rules" && (
          <div className="rules">
            <p>{m.rules || "No rules available"}</p>
            <p>
              Total volume {dollars(m.volume)} · Outcomes{" "}
              {m.outcomes.join(" / ")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
});
