import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, ExternalLink } from "lucide-react";
import { get } from "./api";
import {
  clock,
  date,
  dollars,
  download,
  pct,
  windowPoints,
  type Market,
  type Point,
  type Range,
} from "./market";
import { Change } from "./ui";

type Book = {
  bids: [number, number][];
  asks: [number, number][];
  timestamp: number;
};
type Trade = {
  timestamp: number;
  price: number;
  size: number;
  side: string;
  outcome: string;
};
function useTape<T>(id: string, kind: "book" | "trades") {
  return useQuery({
    queryKey: [kind, id],
    queryFn: ({ signal }) => get<T>("/" + id + "/" + kind, signal),
    refetchInterval: 15000,
  });
}
const shares = (n: number) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const cents = (n: number) => Number((n * 100).toFixed(2)) + "¢";
function Depth({ id, label }: { id: string; label: string }) {
  const { data, isError, refetch } = useTape<Book>(id, "book");
  if (isError)
    return (
      <button className="control" onClick={() => refetch()}>
        Retry order book
      </button>
    );
  if (!data) return <p>Loading order book…</p>;
  const { bids, asks } = data;
  const max = Math.max(...bids.concat(asks).map((level) => level[1]));
  return (
    <>
      <p>
        {label} ·{" "}
        {bids.length && asks.length
          ? "Spread " + cents(asks[0][0] - bids[0][0])
          : "One or both sides empty"}{" "}
        · {clock(data.timestamp)} UTC
      </p>
      <div className="depth">
        {[bids, asks].map((side, i) => (
          <table key={i}>
            <thead>
              <tr>
                <th>{i ? "Ask" : "Bid"}</th>
                <th>Shares</th>
              </tr>
            </thead>
            <tbody>
              {side.map(([p, s]) => (
                <tr key={p}>
                  <td className={i ? "down" : "up"}>
                    <div style={{ width: (s / max) * 100 + "%" }} />
                    {cents(p)}
                  </td>
                  <td>{shares(s)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
    </>
  );
}
function Trades({ id }: { id: string }) {
  const { data, isError, refetch } = useTape<Trade[]>(id, "trades");
  if (isError)
    return (
      <button className="control" onClick={() => refetch()}>
        Retry trades
      </button>
    );
  if (!data) return <p>Loading trades…</p>;
  if (!data.length) return <p>No recent trades</p>;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Time (UTC)</th>
            <th>Side</th>
            <th>Outcome</th>
            <th>Price</th>
            <th>Shares</th>
          </tr>
        </thead>
        <tbody>
          {data.map((t, i) => (
            <tr key={i}>
              <td>
                {date(t.timestamp)} {clock(t.timestamp)}
              </td>
              <td className={t.side === "BUY" ? "up" : "down"}>{t.side}</td>
              <td>{t.outcome}</td>
              <td>{cents(t.price)}</td>
              <td>{shares(t.size)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Prices({ market, rows }: { market: Market; rows: Point[] }) {
  const exportPrices = () =>
    download("history-" + market.id, [
      ["UTC", market.outcomes[0] + " probability"],
      ...rows.map(([t, p]) => [new Date(t * 1000).toISOString(), p]),
    ]);
  return (
    <>
      <button
        className="control"
        onClick={exportPrices}
        disabled={!rows.length}
      >
        <Download />
        Export {rows.length} points
      </button>
      <div className="scroll">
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
}

export function Details({
  market: m,
  points,
  related,
  choose,
  range,
  sample,
}: {
  market: Market;
  points: Point[];
  related: Market[];
  choose: (market: Market) => void;
  range: Range;
  sample: boolean;
}) {
  const rows = windowPoints(points, range, points.at(-1)?.[0] ?? 0);
  const prices = rows.map((p) => p[1]);
  const tabs = sample
    ? ["Prices", "Rules"]
    : ["Order book", "Trades", "Prices", "Rules"];
  if (related.length) tabs.push("Related");
  const [active, setActive] = useState(tabs[0]);
  const tab = tabs.includes(active) ? active : tabs[0];
  return (
    <div className="details">
      <dl>
        {[
          ["24h change", <Change n={m.change24h} />],
          ["7d change", <Change n={m.change7d} />],
          ["Period low", prices.length ? pct(Math.min(...prices), 2) : "—"],
          ["Period high", prices.length ? pct(Math.max(...prices), 2) : "—"],
          ["Liquidity", dollars(m.liquidity)],
          ["24h volume", dollars(m.volume24h)],
        ].map(([label, value]) => (
          <div key={String(label)}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="tabs">
        {tabs.map((name) => (
          <button
            key={name}
            onClick={() => setActive(name)}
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
      <div className="tab-content">
        {tab === "Order book" && <Depth id={m.id} label={m.outcomes[0]} />}
        {tab === "Trades" && <Trades id={m.id} />}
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
                <b>{pct(row.probability, 2)}</b>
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
}
