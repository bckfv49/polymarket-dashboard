import { AlarmButton, type useRules } from "./alerts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import {
  ChevronDown,
  CirclePlus,
  Flame,
  Layers,
  Maximize2,
  Link2,
  Check,
  Radio,
  X,
  TrendingUpDown,
} from "lucide-react";
import { Chart } from "./Chart";
import { Change, Close, Picker, Segments, StarButton, Thumbnail } from "./ui";
import {
  clock,
  date,
  delta,
  endStatus,
  eventClusters,
  formatOdds,
  hasEnded,
  latestPair,
  money,
  movers,
  pct,
  seriesOverlap,
  surgeMovers,
  velocity,
  windowPoints,
  type Market,
  type OddsFormat,
  type Point,
  type Range,
} from "./market";
import { MissingMarketError, useHistory } from "./api";
import { QuoteAge, type QuoteInfo } from "./quote";
import { useLiveQuote, type LiveQuote } from "./ws";

const loadDetails = () => import("./Details");

function Share() {
  const [copied, set] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(location.href);
      set(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => set(false), 2200);
    } catch {
      window.prompt("Copy market URL", location.href);
    }
  }
  return (
    <button
      className="icon"
      title="Copy market URL"
      aria-label={copied ? "Link copied" : "Copy market URL"}
      onClick={copy}
    >
      {copied ? <Check /> : <Link2 />}
    </button>
  );
}

function usePriceFlash(marketId: string, value: number | null, text: string) {
  const previous = useRef({ marketId, value, text });
  const [flash, setFlash] = useState("");

  useLayoutEffect(() => {
    const prev = previous.current;
    previous.current = { marketId, value, text };
    if (
      prev.marketId !== marketId ||
      prev.value === null ||
      value === null ||
      prev.value === value ||
      prev.text === text
    ) {
      setFlash("");
      return;
    }
    setFlash(value > prev.value ? "flash-up" : "flash-down");
    const timer = window.setTimeout(() => setFlash(""), 420);
    return () => window.clearTimeout(timer);
  }, [marketId, value, text]);
  return flash;
}

function QuoteStrip({
  m,
  series,
  range,
  oddsFormat,
  live,
}: {
  m: Market;
  series: Point[];
  range: Range;
  oddsFormat: OddsFormat;
  live?: LiveQuote;
}) {
  const { hasPoints, high, low, position } = useMemo(() => {
    const pts = windowPoints(series, range, series.at(-1)?.[0] ?? 0);
    if (!pts.length) return { hasPoints: false, high: 0, low: 0, position: 50 };
    let lo = Infinity;
    let hi = -Infinity;
    for (const [, p] of pts) {
      if (p < lo) lo = p;
      if (p > hi) hi = p;
    }
    const last = pts.at(-1)![1];
    return {
      hasPoints: true,
      high: hi,
      low: lo,
      position: hi === lo ? 50 : ((last - lo) / (hi - lo)) * 100,
    };
  }, [series, range]);
  const cents = (p: number | null | undefined) =>
    p == null ? "—" : Number((p * 100).toFixed(2)) + "¢";
  const rawBid = live?.bids ? live.bid : m.bid;
  const rawAsk = live?.asks ? live.ask : m.ask;
  const bid = rawBid && rawBid > 0 ? rawBid : null;
  const ask = rawAsk && rawAsk < 1 ? rawAsk : null;
  const bidText = cents(bid);
  const askText = cents(ask);
  const bidFlash = usePriceFlash(m.id, live?.bids ? bid : null, bidText);
  const askFlash = usePriceFlash(m.id, live?.asks ? ask : null, askText);

  return (
    <dl className="quote-strip" aria-label="Quote snapshot">
      <div>
        <dt>Best bid</dt>
        <dd className={(bid ? "up " : "") + bidFlash}>{bidText}</dd>
      </div>
      <div>
        <dt>Best ask</dt>
        <dd className={(ask ? "down " : "") + askFlash}>{askText}</dd>
      </div>
      <div>
        <dt>Spread</dt>
        <dd>{cents(bid && ask && ask >= bid ? ask - bid : null)}</dd>
      </div>
      <div className="day-range">
        <dt>{range === 1 ? "24h" : range + "d"} range</dt>
        <dd>
          {hasPoints ? (
            <>
              {formatOdds(low, oddsFormat)}
              <span className="ruler">
                <i style={{ left: position + "%" }} />
              </span>
              {formatOdds(high, oddsFormat)}
            </>
          ) : (
            "—"
          )}
        </dd>
      </div>
    </dl>
  );
}

type PanelProps = {
  alerts: ReturnType<typeof useRules>;
  market: Market;
  rows: Market[];
  /** When the overview was read. Markets loaded separately carry their own time. */
  timestamp: number;
  /** The feed behind this market failed to refresh. */
  stale: boolean;
  sample: boolean;
  paused?: boolean;
  saved: boolean;
  range: Range;
  setRange: (range: Range) => void;
  compareId: string;
  setCompareId: (id: string) => void;
  compared?: Market;
  /** Set while the compared market has to be loaded separately. */
  compareQuery?: UseQueryResult<Market>;
  oddsFormat?: OddsFormat;
  toggle: () => void;
  choose: (m: Market) => void;
  open?: () => void;
  close?: () => void;
  onInspectWallet?: (wallet: string, label?: string) => void;
};

export function MarketPanel({
  alerts,
  market: m,
  rows,
  timestamp,
  stale,
  sample,
  paused = false,
  saved,
  range,
  setRange,
  compareId,
  setCompareId,
  compared,
  compareQuery,
  oddsFormat = "pct",
  toggle,
  choose,
  open,
  close,
  onInspectWallet,
}: PanelProps) {
  const queryClient = useQueryClient();
  const [picker, setPicker] = useState<"main" | "compare">();
  const comparing = !!compareId && compareId !== m.id;
  const other = comparing ? compared : undefined;
  const history = useHistory(m, sample, range === 1, !paused);
  const secondary = useHistory(other, sample, range === 1, !paused);
  const live = useLiveQuote(m.token, !sample && !paused);
  const detailsMod = useQuery({
    queryKey: ["chunk", "details"],
    queryFn: loadDetails,
    enabled: Boolean(close),
    staleTime: "static",
  });
  const DetailsView = detailsMod.data?.Details;
  const label = m.outcomes[0];
  const title = useRef<HTMLHeadingElement>(null);
  function prefetchDetails() {
    void queryClient.prefetchQuery({
      queryKey: ["chunk", "details"],
      queryFn: loadDetails,
      staleTime: "static",
    });
  }

  // Related contracts reuse the open dialog, including its previous scroll position.
  useLayoutEffect(() => {
    const dialog = title.current?.closest("dialog");
    if (!dialog?.open) return;
    dialog.scrollTop = 0;
    title.current?.focus({ preventScroll: true });
  }, [m.id]);

  const historyEnd = history.data?.at(-1)?.[0];
  const comparison = useMemo(() => {
    if (!secondary.data || historyEnd === undefined) return [];
    return windowPoints(secondary.data, range, historyEnd);
  }, [secondary.data, range, historyEnd]);

  const pair = useMemo(() => {
    if (!history.data || historyEnd === undefined) return null;
    const main = windowPoints(history.data, range, historyEnd);
    const shared = seriesOverlap(main, comparison);
    if (!shared) return null;
    const latest = latestPair(main, comparison, shared.tolerance);
    return { ...shared, latest };
  }, [history.data, comparison, range, historyEnd]);

  const liveMid =
    live.bid !== null &&
    live.ask !== null &&
    live.ask >= live.bid &&
    live.ask - live.bid <= 0.1 + Number.EPSILON
      ? (live.bid + live.ask) / 2
      : null;
  const displayProb = liveMid ?? live.lastPrice ?? m.probability;
  const quoteLive = liveMid !== null || live.lastPrice !== null;
  const quoteAt =
    (liveMid !== null
      ? live.eventAt
        ? Math.floor(live.eventAt / 1000)
        : live.updatedAt
      : live.lastPrice !== null
        ? live.tradeAt
        : null) ??
    m.asOf ??
    timestamp;
  const quote = useMemo(
    () => ({ id: m.id, price: displayProb, at: quoteAt, live: quoteLive }),
    [m.id, displayProb, quoteAt, quoteLive],
  );
  const { check } = alerts;
  useEffect(() => {
    if (quote.live) check([quote]);
  }, [quote, check]);
  const quoteInfo = useMemo<QuoteInfo>(
    () => ({
      origin:
        liveMid !== null
          ? "midpoint"
          : quoteLive
            ? "trade"
            : sample
              ? "sample"
              : "snapshot",
      at: quoteAt,
      stale,
    }),
    [liveMid === null, quoteLive, sample, quoteAt, stale],
  );
  const priceText = formatOdds(displayProb, oddsFormat);
  const flash = usePriceFlash(
    m.id,
    live.connected ? displayProb : null,
    priceText,
  );
  const vel = velocity(m);
  // Recorded samples keep the clock of the day they were taken.
  const now = sample ? timestamp : Date.now() / 1000;

  const pickerRows = useMemo(() => {
    const candidates = rows.filter((item) => item.id !== m.id);
    if (picker !== "compare" || !m.event) return candidates;
    // Bubble sibling outcomes from the same event to the top for quick multi-outcome overlays.
    return [...candidates].sort(
      (a, b) => Number(b.event === m.event) - Number(a.event === m.event),
    );
  }, [rows, m.id, m.event, picker]);

  return (
    <section
      className={"market-panel " + (!close ? "panel" : "")}
      aria-label="Market history"
    >
      <div className="market-title">
        <Thumbnail m={m} />
        <div className="market-name">
          <h2 ref={title} tabIndex={close ? -1 : undefined}>
            {close ? (
              m.question
            ) : (
              <button
                className="select-market"
                title={m.question + " · Switch market"}
                onClick={() => setPicker("main")}
              >
                <span>{m.question}</span>
                <ChevronDown />
              </button>
            )}
          </h2>
          <div className="meta">
            <span>{m.category}</span>
            <span>{money(m.volume)} volume</span>
            {m.end !== null && (
              <span>
                {hasEnded(m.end, now)
                  ? endStatus(m.end, now)
                  : "Ends " + date(m.end, true)}
              </span>
            )}
            {live.connected && (
              <span className="ws-pill" title="Streaming live CLOB ticks">
                <Radio size={11} /> WS
              </span>
            )}
          </div>
        </div>
        <div className="tools">
          {!sample && (
            <AlarmButton key={m.id} market={m} store={alerts} quote={quote} />
          )}
          {close && <Share />}
          <StarButton m={m} saved={saved} toggle={toggle} />
          {close ? (
            <Close close={close} />
          ) : (
            <button
              className="icon"
              aria-label="Market details"
              title="Market details"
              onPointerEnter={prefetchDetails}
              onFocus={prefetchDetails}
              onClick={open}
            >
              <Maximize2 />
            </button>
          )}
        </div>
      </div>
      <div className="price-row">
        <div className="quote">
          <strong className={flash} title={"Quote · " + pct(displayProb, 3)}>
            {priceText}
          </strong>
          <span className="outcome" title={label}>
            {label}
            {oddsFormat !== "pct" && (
              <span className="muted"> · {pct(displayProb)}</span>
            )}
          </span>
          {m.change24h !== null && (
            <>
              <Change n={m.change24h} arrow />
              <span className="muted">24h</span>
            </>
          )}
          {vel !== null && vel >= 1.8 && (
            <span className="vel-badge" title="24h volume vs 7-day average">
              <Flame size={12} /> {vel.toFixed(1)}×
            </span>
          )}
          <QuoteAge quote={quoteInfo} />
        </div>
        <div className="chart-options">
          {rows.some((r) => r.id !== m.id) && (
            <button
              className="compare"
              title="Compare markets"
              aria-label="Compare markets"
              onClick={() => setPicker("compare")}
            >
              <CirclePlus />
              <span>Compare</span>
            </button>
          )}
          <Segments<Range>
            label="History period"
            items={[
              [1, "24H"],
              [7, "7D"],
              [30, "30D"],
            ]}
            selected={range}
            select={setRange}
          />
        </div>
      </div>
      {comparing && !other && (
        <div className="comparison" role="status">
          <span>
            {compareQuery?.isPending
              ? "Loading comparison…"
              : !compareQuery ||
                  compareQuery.error instanceof MissingMarketError
                ? "The compared market is closed or unavailable"
                : "Could not load the compared market"}
          </span>
          {compareQuery?.isError &&
            !(compareQuery.error instanceof MissingMarketError) && (
              <button
                disabled={compareQuery.isFetching}
                onClick={() => void compareQuery.refetch()}
              >
                Retry comparison
              </button>
            )}
          <button
            className="icon"
            aria-label="Remove comparison"
            onClick={() => setCompareId("")}
          >
            <X />
          </button>
        </div>
      )}
      {other && (
        <div className="comparison">
          <span title={m.question}>
            <i />
            {m.question} · {m.outcomes[0]}
          </span>
          <span title={other.question}>
            <i className="compare-dot" />
            {other.question} · {other.outcomes[0]}
          </span>
          {secondary.isError ? (
            <button onClick={() => secondary.refetch()}>
              Retry comparison
            </button>
          ) : (
            <b>
              {secondary.isPending || history.isPending
                ? "Loading…"
                : !secondary.data?.length || historyEnd === undefined
                  ? "No history"
                  : !comparison.length
                    ? "No overlap"
                    : !pair
                      ? "No overlap"
                      : comparison.length < 2
                        ? "One point"
                        : formatOdds(
                            comparison[comparison.length - 1][1],
                            oddsFormat,
                          )}
            </b>
          )}
          <button
            className="icon"
            aria-label="Remove comparison"
            onClick={() => setCompareId("")}
          >
            <X />
          </button>
        </div>
      )}
      {other && pair && !secondary.isError && (
        <p className="comparison-note">
          {pair.latest ? (
            <>
              Difference <b>{delta(pair.latest[0][1] - pair.latest[1][1])}</b>{" "}
              on {date(pair.latest[0][0])} at{" "}
              {clock(pair.latest[0][0]).slice(0, 5)}
              {pair.latest[0][0] !== pair.latest[1][0] &&
                ` · second price from ${date(pair.latest[1][0])}, ${clock(pair.latest[1][0]).slice(0, 5)}`}
            </>
          ) : (
            "No prices close enough in time to compare"
          )}
          {" · "}shared period {date(pair.from)} to {date(pair.to)}
        </p>
      )}
      {history.isError && !!history.data?.length && (
        <p role="status">
          Showing the last available price history.{" "}
          <button className="inline-link" onClick={() => history.refetch()}>
            Retry price history
          </button>
        </p>
      )}
      {history.data?.length ? (
        <Chart
          key={[m.id, range, compareId].join(":")}
          series={history.data}
          comparison={
            pair && comparison.length >= 2 && !secondary.isError
              ? comparison
              : undefined
          }
          tolerance={pair?.tolerance}
          range={range}
          oddsFormat={oddsFormat}
        />
      ) : (
        <div className="chart empty" role="status">
          {history.isPending ? (
            <div className="chart-skeleton" aria-busy="true" />
          ) : history.isError ? (
            <button className="control" onClick={() => history.refetch()}>
              Retry price history
            </button>
          ) : (
            "No price history for this market"
          )}
        </div>
      )}
      {!close && !sample && (
        <QuoteStrip
          m={m}
          range={range}
          oddsFormat={oddsFormat}
          series={history.data ?? []}
          live={live}
        />
      )}
      {close &&
        (DetailsView ? (
          <DetailsView
            market={
              displayProb === m.probability
                ? m
                : { ...m, probability: displayProb }
            }
            sample={sample}
            paused={paused}
            range={range}
            oddsFormat={oddsFormat}
            live={live}
            quote={quoteInfo}
            onInspectWallet={onInspectWallet}
            related={rows.filter(
              (row) => row.id !== m.id && m.event && row.event === m.event,
            )}
            choose={choose}
            points={history.data ?? []}
          />
        ) : detailsMod.isError ? (
          <div className="empty">
            <p>Unable to load market details</p>
            <button className="control" onClick={() => location.reload()}>
              Reload terminal
            </button>
          </div>
        ) : (
          <div className="skeleton-stack pad" aria-busy="true">
            <div className="skeleton-row" />
            <div className="skeleton-row" />
          </div>
        ))}
      {picker && (
        <Picker
          title={picker === "main" ? "Switch market" : "Compare markets"}
          rows={pickerRows}
          oddsFormat={oddsFormat}
          choose={(item) => {
            if (picker === "main") choose(item);
            else setCompareId(item.id);
            setPicker(undefined);
          }}
          close={() => setPicker(undefined)}
        />
      )}
    </section>
  );
}

export function Movers({
  rows,
  choose,
  selected,
  oddsFormat = "pct",
}: {
  rows: Market[];
  choose: (m: Market) => void;
  selected: string;
  oddsFormat?: OddsFormat;
}) {
  const [mode, setMode] = useState<"movers" | "surge" | "events">("movers");
  const [period, setPeriod] = useState<"change24h" | "change7d">("change24h");
  const leaders = useMemo(() => movers(rows, period), [rows, period]);
  const surges = useMemo(() => surgeMovers(rows), [rows]);
  const clusters = useMemo(() => eventClusters(rows).slice(0, 5), [rows]);

  return (
    <section className="panel movers">
      <div className="movers-head">
        <h2
          title={
            mode === "movers"
              ? "Largest absolute moves, one contract per event"
              : mode === "surge"
                ? "Highest 24h volume relative to 7-day daily average"
                : "Events ranked by loaded 24h volume. Σ covers only loaded negative risk markets."
          }
        >
          {mode === "movers" ? (
            <TrendingUpDown />
          ) : mode === "surge" ? (
            <Flame />
          ) : (
            <Layers />
          )}
          {mode === "movers"
            ? "Top movers"
            : mode === "surge"
              ? "Volume surge"
              : "Top events"}
        </h2>
        <div className="movers-controls">
          {mode === "movers" && (
            <Segments<"change24h" | "change7d">
              label="Movers period"
              items={[
                ["change24h", "24H"],
                ["change7d", "7D"],
              ]}
              selected={period}
              select={setPeriod}
            />
          )}
        </div>
      </div>

      <div className="rail-tabs" role="group" aria-label="Signal rail mode">
        {(
          [
            ["movers", "Movers"],
            ["surge", "Surge"],
            ["events", "Events"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            aria-pressed={mode === id}
            onClick={() => setMode(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "movers" && (
        <>
          {leaders.map((m) => (
            <button
              key={m.id}
              className="rail-row"
              title={m.question + " · " + m.outcomes[0]}
              aria-pressed={selected === m.id}
              onClick={() => choose(m)}
            >
              <Thumbnail m={m} />
              <span className="mover-title">
                {m.outcomes[0] !== "Yes" && m.outcomes[0] + " · "}
                {m.question}
              </span>
              <span className="mover-price">
                <b>{formatOdds(m.probability, oddsFormat)}</b>
                <Change n={m[period]} />
              </span>
            </button>
          ))}
          {!leaders.length && (
            <p className="rail-empty">No reported moves in this period</p>
          )}
        </>
      )}

      {mode === "surge" && (
        <>
          {surges.map(({ m, v }) => (
            <button
              key={m.id}
              className="rail-row"
              title={m.question}
              aria-pressed={selected === m.id}
              onClick={() => choose(m)}
            >
              <Thumbnail m={m} />
              <span className="mover-title">
                {m.question}
                <small>{money(m.volume24h)} in 24h</small>
              </span>
              <span className="mover-price">
                <b className="up">{v.toFixed(1)}×</b>
                <span className="muted mono">
                  {formatOdds(m.probability, oddsFormat)}
                </span>
              </span>
            </button>
          ))}
          {!surges.length && (
            <p className="rail-empty">
              No unusual 24h volume surges in this selection
            </p>
          )}
        </>
      )}

      {mode === "events" && (
        <>
          {clusters.map((c) => (
            <button
              key={c.event}
              className="rail-row"
              title={c.label + " · " + c.count + " loaded contracts"}
              aria-pressed={selected === c.topMarket.id}
              onClick={() => choose(c.topMarket)}
            >
              <Thumbnail m={c.topMarket} />
              <span className="mover-title">
                {c.label}
                {c.probSum !== null && (
                  <small>
                    {c.count} markets · {money(c.volume24h)} 24h
                  </small>
                )}
              </span>
              <span className="mover-price">
                {c.probSum === null ? (
                  <>
                    <b>{c.count} markets</b>
                    <span className="muted mono">{money(c.volume24h)} 24h</span>
                  </>
                ) : (
                  <>
                    <b>Σ {pct(c.probSum, 1)}</b>
                    <span className="muted">Loaded only</span>
                  </>
                )}
              </span>
            </button>
          ))}
          {!clusters.length && (
            <p className="rail-empty">
              No multi-outcome events with 2+ loaded markets
            </p>
          )}
        </>
      )}
    </section>
  );
}
