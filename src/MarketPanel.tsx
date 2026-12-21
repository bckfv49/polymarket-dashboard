import { useState } from "react";
import {
  ChevronDown,
  CirclePlus,
  Maximize2,
  X,
  TrendingUpDown,
} from "lucide-react";
import { Chart } from "./Chart";
import { Change, Close, Picker, Segments, StarButton, Thumbnail } from "./ui";
import { date, money, movers, pct, type Market, type Range } from "./market";
import { useHistory } from "./api";
import { Details } from "./Details";

type PanelProps = {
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
  const history = useHistory(m, sample);
  const secondary = useHistory(other, sample);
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
          key={m.id + range + compareId}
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
      {close && (
        <Details
          market={m}
          sample={sample}
          range={range}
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
