import { AlarmButton, type useRules } from "./alerts";
import { useState } from "react";
import {
  ChevronDown,
  CirclePlus,
  Maximize2,
  Link2,
  Check,
  X,
  TrendingUpDown,
} from "lucide-react";
import { Chart } from "./Chart";
import { Change, Close, Picker, Segments, StarButton, Thumbnail } from "./ui";
import {
  date,
  money,
  movers,
  pct,
  windowPoints,
  type Point,
  type Market,
  type Range,
} from "./market";
import { useHistory } from "./api";
import { Details } from "./Details";

function Share() {
  const [copied, set] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(location.href);
      set(true);
      setTimeout(() => set(false), 2200);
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

function QuoteStrip({
  m,
  series,
  range,
}: {
  m: Market;
  series: Point[];
  range: Range;
}) {
  const prices = windowPoints(series, range, series.at(-1)?.[0] ?? 0).map(
    (p) => p[1],
  );
  const high = Math.max(...prices),
    low = Math.min(...prices);
  const position =
    high === low ? 50 : ((prices.at(-1)! - low) / (high - low)) * 100;
  const cents = (p: number | null | undefined) =>
    p == null ? "—" : Number((p * 100).toFixed(2)) + "¢";
  const bid = m.bid && m.bid > 0 ? m.bid : null;
  const ask = m.ask && m.ask < 1 ? m.ask : null;
  return (
    <dl className="quote-strip" aria-label="Quote snapshot">
      <div>
        <dt>Best bid</dt>
        <dd className={bid ? "up" : ""}>{cents(bid)}</dd>
      </div>
      <div>
        <dt>Best ask</dt>
        <dd className={ask ? "down" : ""}>{cents(ask)}</dd>
      </div>
      <div>
        <dt>Spread</dt>
        <dd>{cents(bid && ask && ask >= bid ? ask - bid : null)}</dd>
      </div>
      <div className="day-range">
        <dt>{range === 1 ? "24h" : range + "d"} range</dt>
        <dd>
          {prices.length ? (
            <>
              {pct(low)}
              <span className="ruler">
                <i style={{ left: position + "%" }} />
              </span>
              {pct(high)}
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
  sample: boolean;
  saved: boolean;
  toggle: () => void;
  choose: (m: Market) => void;
  open?: () => void;
  close?: () => void;
};
export function MarketPanel({
  alerts,
  market: m,
  rows,
  sample,
  saved,
  toggle,
  choose,
  open,
  close,
}: PanelProps) {
  const [range, setRange] = useState<Range>(7);
  const [picker, setPicker] = useState<"main" | "compare">();
  const [compareId, setCompareId] = useState("");
  const other = rows.find((item) => item.id === compareId && item.id !== m.id);
  const history = useHistory(m, sample, range === 1);
  const secondary = useHistory(other, sample, range === 1);
  const label = m.outcomes[0];
  return (
    <section
      className={"market-panel " + (!close ? "panel" : "")}
      aria-label="Market history"
    >
      <div className="market-title">
        <Thumbnail m={m} />
        <div className="market-name">
          <h2>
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
            {m.end && <span>Ends {date(m.end, true)}</span>}
          </div>
        </div>
        <div className="tools">
          {!sample && <AlarmButton key={m.id} market={m} store={alerts} />}
          {close && <Share />}
          <StarButton m={m} saved={saved} toggle={toggle} />
          {close ? (
            <Close close={close} />
          ) : (
            <button
              className="icon"
              aria-label="Market details"
              title="Market details"
              onClick={open}
            >
              <Maximize2 />
            </button>
          )}
        </div>
      </div>
      <div className="price-row">
        <div className="quote">
          <strong title={"Gamma quote · " + pct(m.probability, 3)}>
            {pct(m.probability)}
          </strong>
          <span className="outcome" title={label}>
            {label}
          </span>
          {m.change24h !== null && (
            <>
              <Change n={m.change24h} arrow />
              <span className="muted">24h</span>
            </>
          )}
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
          <b>
            {secondary.isError || secondary.data?.length === 0
              ? "No history"
              : pct(other.probability)}
          </b>
          <button
            className="icon"
            aria-label="Remove comparison"
            onClick={() => setCompareId("")}
          >
            <X />
          </button>
        </div>
      )}
      {history.data?.length ? (
        <Chart
          key={[m.id, range, compareId].join(":")}
          series={history.data}
          comparison={secondary.data}
          range={range}
        />
      ) : (
        <div className="chart empty" role="status">
          {history.isPending ? (
            "Loading price history…"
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
        <QuoteStrip m={m} range={range} series={history.data ?? []} />
      )}
      {close && (
        <Details
          market={m}
          sample={sample}
          range={range}
          related={rows.filter(
            (row) => row.id !== m.id && m.event && row.event === m.event,
          )}
          choose={choose}
          points={history.data ?? []}
        />
      )}
      {picker && (
        <Picker
          title={picker === "main" ? "Switch market" : "Compare markets"}
          rows={rows.filter((item) => item.id !== m.id)}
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
}: {
  rows: Market[];
  choose: (m: Market) => void;
  selected: string;
}) {
  const [period, setPeriod] = useState<"change24h" | "change7d">("change24h");
  const leaders = movers(rows, period);
  return (
    <section className="panel movers">
      <div className="movers-head">
        <h2 title="Largest absolute moves, one contract per event">
          <TrendingUpDown />
          Top movers
        </h2>
        <Segments<"change24h" | "change7d">
          label="Movers period"
          items={[
            ["change24h", "24H"],
            ["change7d", "7D"],
          ]}
          selected={period}
          select={setPeriod}
        />
      </div>
      {leaders.map((m) => (
        <button
          key={m.id}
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
            <b>{pct(m.probability)}</b>
            <Change n={m[period]} />
          </span>
        </button>
      ))}
      {!leaders.length && <p>No reported moves in this period</p>}
    </section>
  );
}
