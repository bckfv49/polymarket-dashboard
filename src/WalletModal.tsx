import { useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  Download,
  ExternalLink,
  Wallet,
} from "lucide-react";
import {
  useWalletPositions,
  useWalletProfile,
  type CashflowEvent,
  type EquityPoint,
  type WalletPosition,
} from "./api";
import {
  analyzeTrader,
  clock,
  date,
  dollars,
  download,
  formatHoldTime,
  money,
  pct,
  shortWallet,
} from "./market";
import { Close, Modal, Segments } from "./ui";

function EquityChart({
  points,
  cashflows,
}: {
  points: EquityPoint[];
  cashflows: CashflowEvent[];
}) {
  const [mode, setMode] = useState<"pnl" | "cashflow">("pnl");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const series = useMemo(() => {
    if (mode === "pnl") {
      return points.map((pt) => ({
        timestamp: pt.timestamp,
        value: pt.economicPnl,
        sub:
          "Realized " +
          money(pt.realizedPnl) +
          " · Vol " +
          money(pt.volumeUsdc),
      }));
    }
    const asc = [...cashflows].sort((a, b) => a.timestamp - b.timestamp);
    let running = 0;
    return asc.map((ev) => {
      running += ev.type === "DEPOSIT" ? ev.amount : -ev.amount;
      return {
        timestamp: ev.timestamp,
        value: running,
        sub:
          (ev.type === "DEPOSIT" ? "Deposit +" : "Withdraw −") +
          money(ev.amount),
      };
    });
  }, [mode, points, cashflows]);

  const geom = useMemo(() => {
    if (series.length < 2) return null;
    const W = 760;
    const H = 168;
    const padR = 72;
    const padB = 22;
    const plotW = W - padR;
    const plotH = H - padB - 10;
    const vals = series.map((s) => s.value);
    let minV = Math.min(0, ...vals);
    let maxV = Math.max(0, ...vals);
    if (maxV === minV) {
      maxV += 1;
      minV -= 1;
    }
    const startT = series[0].timestamp;
    const endT = Math.max(startT + 1, series.at(-1)!.timestamp);
    const x = (t: number) => 4 + ((t - startT) / (endT - startT)) * (plotW - 8);
    const y = (v: number) => 10 + (1 - (v - minV) / (maxV - minV)) * plotH;
    const path = series
      .map(
        (s, i) =>
          (i ? "L" : "M") +
          x(s.timestamp).toFixed(1) +
          " " +
          y(s.value).toFixed(1),
      )
      .join("");
    const zeroY = y(0);
    const last = series.at(-1)!;
    const area =
      path +
      `L${x(last.timestamp).toFixed(1)} ${zeroY.toFixed(1)}H${x(startT).toFixed(1)}Z`;
    return {
      W,
      H,
      plotW,
      plotH,
      minV,
      maxV,
      startT,
      endT,
      x,
      y,
      path,
      area,
      zeroY,
    };
  }, [series]);

  const active =
    hoverIdx !== null && series[hoverIdx] ? series[hoverIdx] : series.at(-1);

  return (
    <div className="dossier-chart-card">
      <div className="dossier-chart-head">
        <div>
          <span className="muted">
            {mode === "pnl"
              ? "All-time economic PnL curve"
              : "Cumulative net deposits"}
          </span>
          {active && (
            <strong
              className={
                "mono " +
                (mode === "pnl" ? (active.value >= 0 ? "up" : "down") : "")
              }
            >
              {active.value > 0 ? "+" : ""}
              {money(active.value)}
              <small className="muted">
                {" "}
                · {date(active.timestamp, true)} · {active.sub}
              </small>
            </strong>
          )}
        </div>
        {cashflows.length >= 2 && (
          <Segments<"pnl" | "cashflow">
            label="Chart series"
            items={[
              ["pnl", "PnL curve"],
              ["cashflow", "Net deposits"],
            ]}
            selected={mode}
            select={(m) => {
              setMode(m);
              setHoverIdx(null);
            }}
          />
        )}
      </div>
      {geom ? (
        <svg
          className="equity-svg"
          viewBox={`0 0 ${geom.W} ${geom.H}`}
          onPointerLeave={() => setHoverIdx(null)}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(
              0,
              Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)),
            );
            const targetT = geom.startT + ratio * (geom.endT - geom.startT);
            let best = 0;
            let dist = Math.abs(series[0].timestamp - targetT);
            for (let i = 1; i < series.length; i++) {
              const d = Math.abs(series[i].timestamp - targetT);
              if (d < dist) {
                dist = d;
                best = i;
              }
            }
            setHoverIdx(best);
          }}
        >
          <line
            x1="0"
            x2={geom.plotW}
            y1={geom.zeroY}
            y2={geom.zeroY}
            className="gridline"
            strokeDasharray="3 3"
          />
          <line
            x1="0"
            x2={geom.plotW}
            y1="10"
            y2="10"
            className="gridline"
            strokeDasharray="2 4"
          />
          <path
            d={geom.area}
            fill={
              mode === "pnl"
                ? series.at(-1)!.value >= 0
                  ? "var(--up)"
                  : "var(--down)"
                : "var(--series)"
            }
            fillOpacity="0.11"
          />
          <path
            d={geom.path}
            fill="none"
            stroke={
              mode === "pnl"
                ? series.at(-1)!.value >= 0
                  ? "var(--up)"
                  : "var(--down)"
                : "var(--series)"
            }
            strokeWidth="1.8"
          />
          {active && (
            <>
              <line
                x1={geom.x(active.timestamp)}
                x2={geom.x(active.timestamp)}
                y1="6"
                y2={geom.H - 22}
                stroke="var(--muted)"
                strokeDasharray="2 3"
              />
              <circle
                cx={geom.x(active.timestamp)}
                cy={geom.y(active.value)}
                r="4"
                fill="var(--series)"
                stroke="var(--panel)"
                strokeWidth="2"
              />
            </>
          )}
          <text x={geom.W - 2} y="14" textAnchor="end">
            {money(geom.maxV)}
          </text>
          {Math.abs(geom.zeroY + 4 - 14) > 15 && (
            <text x={geom.W - 2} y={geom.zeroY + 4} textAnchor="end">
              $0
            </text>
          )}
          {geom.minV < 0 && Math.abs(geom.H - 24 - (geom.zeroY + 4)) > 15 && (
            <text x={geom.W - 2} y={geom.H - 24} textAnchor="end">
              {money(geom.minV)}
            </text>
          )}
          <text x="4" y={geom.H - 4} textAnchor="start">
            {date(geom.startT, true)}
          </text>
          <text x={geom.plotW - 4} y={geom.H - 4} textAnchor="end">
            {date(geom.endT, true)}
          </text>
        </svg>
      ) : (
        <p className="muted">Not enough historical points to plot curve.</p>
      )}
    </div>
  );
}

function DepositsTab({
  wallet,
  cashflows,
  summary,
}: {
  wallet: string;
  cashflows: CashflowEvent[];
  summary: {
    totalDeposited: number;
    totalWithdrawn: number;
    netDeposited: number;
    depositCount: number;
    withdrawalCount: number;
    firstDepositAt: number | null;
    lastDepositAt: number | null;
    largestDeposit: number;
    largestWithdrawal: number;
    avgDeposit: number;
    houseMoney: boolean;
    truncated: boolean;
  };
}) {
  const [filter, setFilter] = useState<"ALL" | "DEPOSIT" | "WITHDRAWAL">("ALL");

  const withRunning = useMemo(() => {
    const asc = [...cashflows].sort((a, b) => a.timestamp - b.timestamp);
    let running = 0;
    const enriched = asc.map((ev) => {
      running += ev.type === "DEPOSIT" ? ev.amount : -ev.amount;
      return { ...ev, runningNet: running };
    });
    return enriched.reverse();
  }, [cashflows]);

  const rows = useMemo(
    () =>
      filter === "ALL"
        ? withRunning
        : withRunning.filter((e) => e.type === filter),
    [withRunning, filter],
  );

  function exportCsv() {
    download("deposits-" + wallet.slice(0, 10), [
      ["Timestamp UTC", "Type", "Amount USDC", "Running Net Flow", "Tx Hash"],
      ...withRunning.map((e) => [
        new Date(e.timestamp * 1000).toISOString(),
        e.type,
        e.amount,
        Number(e.runningNet.toFixed(2)),
        e.txHash,
      ]),
    ]);
  }

  const maxFlow = Math.max(
    1,
    summary.largestDeposit,
    summary.largestWithdrawal,
  );

  return (
    <div className="deposits-tab">
      <dl className="deposit-kpis">
        <div>
          <dt>Total deposited</dt>
          <dd className="mono up">{money(summary.totalDeposited)}</dd>
          <small>
            {summary.depositCount} deposits · avg {money(summary.avgDeposit)}
          </small>
        </div>
        <div>
          <dt>Total withdrawn</dt>
          <dd className="mono down">{money(summary.totalWithdrawn)}</dd>
          <small>
            {summary.withdrawalCount} withdrawals · max{" "}
            {money(summary.largestWithdrawal)}
          </small>
        </div>
        <div>
          <dt>Net capital flow</dt>
          <dd className={"mono " + (summary.houseMoney ? "up" : "")}>
            {summary.netDeposited > 0 ? "+" : ""}
            {money(summary.netDeposited)}
          </dd>
          <small>
            {summary.houseMoney
              ? "Playing on house money"
              : "Net capital at risk"}
          </small>
        </div>
        <div>
          <dt>Funding span</dt>
          <dd className="mono">
            {summary.firstDepositAt ? date(summary.firstDepositAt, true) : "—"}
          </dd>
          <small>
            {summary.lastDepositAt
              ? "Latest " + date(summary.lastDepositAt, true)
              : "No recorded deposits"}
          </small>
        </div>
      </dl>

      <div className="deposit-bar-row">
        <Segments<"ALL" | "DEPOSIT" | "WITHDRAWAL">
          label="Cashflow filter"
          items={[
            ["ALL", `All (${cashflows.length})`],
            ["DEPOSIT", `Deposits (${summary.depositCount})`],
            ["WITHDRAWAL", `Withdrawals (${summary.withdrawalCount})`],
          ]}
          selected={filter}
          select={setFilter}
        />
        <button
          className="control"
          onClick={exportCsv}
          disabled={!cashflows.length}
        >
          <Download size={14} />
          Export CSV
        </button>
      </div>

      {summary.truncated && (
        <p className="sim-warn">
          Showing the most recent 3,000 deposit and withdrawal events.
        </p>
      )}

      {!rows.length ? (
        <div className="empty">
          <p>No recorded deposit or withdrawal transactions for this wallet.</p>
        </div>
      ) : (
        <div className="scroll">
          <table className="compact-table cashflow-table">
            <thead>
              <tr>
                <th>Date (UTC)</th>
                <th>Type</th>
                <th>Amount</th>
                <th>Running net</th>
                <th>Polygon tx</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 200).map((ev, i) => (
                <tr key={ev.txHash + ":" + ev.timestamp + ":" + i}>
                  <td className="mono">
                    {date(ev.timestamp, true)} {clock(ev.timestamp).slice(0, 5)}
                  </td>
                  <td>
                    <span
                      className={
                        "badge " + (ev.type === "DEPOSIT" ? "up" : "down")
                      }
                    >
                      {ev.type === "DEPOSIT" ? (
                        <ArrowDownLeft size={12} />
                      ) : (
                        <ArrowUpRight size={12} />
                      )}
                      {ev.type === "DEPOSIT" ? "Deposit" : "Withdrawal"}
                    </span>
                  </td>
                  <td className="mono notional-cell" title={dollars(ev.amount)}>
                    <div
                      className={
                        "notional-bar " +
                        (ev.type === "DEPOSIT" ? "up" : "down")
                      }
                      style={{
                        width: Math.min(100, (ev.amount / maxFlow) * 100) + "%",
                      }}
                    />
                    <span className={ev.type === "DEPOSIT" ? "up" : "down"}>
                      {ev.type === "DEPOSIT" ? "+" : "−"}
                      {dollars(ev.amount)}
                    </span>
                  </td>
                  <td className="mono muted">
                    {ev.runningNet > 0 ? "+" : ""}
                    {money(ev.runningNet)}
                  </td>
                  <td>
                    {ev.txHash ? (
                      <a
                        className="inline-link mono"
                        href={"https://polygonscan.com/tx/" + ev.txHash}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {ev.txHash.slice(0, 8)}…
                        <ExternalLink size={12} />
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function PositionsTable({
  rows,
  closed = false,
}: {
  rows: WalletPosition[];
  closed?: boolean;
}) {
  if (!rows.length) {
    return (
      <div className="empty">
        <p>
          {closed
            ? "No closed positions returned for this wallet."
            : "No active open positions found for this wallet."}
        </p>
      </div>
    );
  }
  return (
    <div className="scroll">
      <table className="compact-table">
        <thead>
          <tr>
            <th>Market</th>
            <th>Side</th>
            <th>Shares</th>
            <th>Entry</th>
            <th>{closed ? "Hold" : "Now"}</th>
            {!closed && <th>Value</th>}
            <th>{closed ? "Realized PnL" : "Unrealized PnL"}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((pos, idx) => {
            const holdH =
              pos.firstEntryAt &&
              pos.lastEventAt &&
              pos.lastEventAt > pos.firstEntryAt
                ? (pos.lastEventAt - pos.firstEntryAt) / 3600
                : null;
            return (
              <tr key={pos.conditionId + ":" + pos.outcome + ":" + idx}>
                <td className="cell-title">
                  {pos.eventSlug ? (
                    <a
                      href={
                        "https://polymarket.com/event/" +
                        encodeURIComponent(pos.eventSlug)
                      }
                      target="_blank"
                      rel="noreferrer"
                    >
                      {pos.title}
                    </a>
                  ) : (
                    pos.title
                  )}
                </td>
                <td>
                  <span
                    className={
                      "badge " +
                      (pos.outcome.toLowerCase() === "no" ? "down" : "up")
                    }
                  >
                    {pos.outcome || "Yes"}
                  </span>
                </td>
                <td className="mono">
                  {pos.size.toLocaleString("en-US", {
                    maximumFractionDigits: 1,
                  })}
                </td>
                <td className="mono">{pct(pos.avgPrice, 1)}</td>
                <td className="mono">
                  {closed ? formatHoldTime(holdH) : pct(pos.currentPrice, 1)}
                </td>
                {!closed && (
                  <td className="mono" title={dollars(pos.value)}>
                    {money(pos.value)}
                  </td>
                )}
                <td
                  className={
                    "mono " + (pos.pnl > 0 ? "up" : pos.pnl < 0 ? "down" : "")
                  }
                >
                  {(pos.pnl > 0 ? "+" : "") + money(pos.pnl)}{" "}
                  <span className="muted">
                    ({pos.pnlPct > 0 ? "+" : ""}
                    {pos.pnlPct.toFixed(1)}%)
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function WalletModal({
  wallet,
  label,
  close,
}: {
  wallet: string;
  label?: string;
  close: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<
    "overview" | "deposits" | "positions" | "closed"
  >("overview");
  const profile = useWalletProfile(wallet);
  const hasFullProfile = Boolean(profile.data?.attribution);
  // Fallback to lightweight positions endpoint if full profile fails.
  const fallbackPos = useWalletPositions(
    profile.isError || (profile.isSuccess && !hasFullProfile) ? wallet : null,
  );

  const data = hasFullProfile ? profile.data : undefined;
  const openPositions = useMemo(
    () => data?.openPositions ?? fallbackPos.data ?? [],
    [data?.openPositions, fallbackPos.data],
  );
  const closedPositions = useMemo(
    () => data?.closedPositions ?? [],
    [data?.closedPositions],
  );

  const analytics = useMemo(() => {
    if (!data) return null;
    return analyzeTrader(data);
  }, [data]);

  const fallbackSummary = useMemo(() => {
    const totalValue = openPositions.reduce((acc, r) => acc + r.value, 0);
    const totalCost = openPositions.reduce((acc, r) => acc + r.cost, 0);
    const totalPnl = openPositions.reduce((acc, r) => acc + r.pnl, 0);
    return {
      totalValue,
      totalPnl,
      roi: totalCost > 0 ? (totalPnl / totalCost) * 100 : null,
    };
  }, [openPositions]);

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(wallet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Wallet address", wallet);
    }
  }

  const displayName =
    data?.name && !data.name.startsWith("0x")
      ? data.name
      : label || data?.name || shortWallet(wallet);

  const attr = data?.attribution;
  const cf = data?.cashflowSummary;
  const loading = profile.isPending;

  return (
    <Modal wide label="Wallet positions" close={close}>
      <div className="wallet-modal">
        <div className="dialog-heading">
          <div className="wallet-head">
            <span className="thumb fallback">
              <Wallet />
            </span>
            <div className="wallet-identity">
              <div className="wallet-title-row">
                <h2>{displayName}</h2>
                {analytics && (
                  <span
                    className={
                      "edge-pill " +
                      (analytics.edgeScore >= 65
                        ? "up"
                        : analytics.edgeScore <= 35
                          ? "down"
                          : "")
                    }
                    title="Composite score across profitability, consistency, win rate, drawdown and fee efficiency"
                  >
                    Edge {analytics.edgeScore}/100
                  </span>
                )}
              </div>
              <div className="meta">
                <span className="mono">{shortWallet(wallet)}</span>
                {data?.joinDate && (
                  <span>
                    Joined {date(data.joinDate, true)}
                    {analytics?.accountAgeDays
                      ? ` (${analytics.accountAgeDays}d)`
                      : ""}
                  </span>
                )}
                {data && data.views > 0 && (
                  <span>{data.views.toLocaleString("en-US")} views</span>
                )}
                <button
                  className="inline-link"
                  onClick={copyAddress}
                  title="Copy full address"
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  {copied ? "Copied" : "Copy"}
                </button>
                <a
                  className="inline-link"
                  href={"https://polymarket.com/profile/" + wallet}
                  target="_blank"
                  rel="noreferrer"
                >
                  Polymarket <ExternalLink size={12} />
                </a>
                <a
                  className="inline-link"
                  href={"https://polygonscan.com/address/" + wallet}
                  target="_blank"
                  rel="noreferrer"
                >
                  Polygonscan <ExternalLink size={12} />
                </a>
              </div>
              {analytics && analytics.tags.length > 0 && (
                <div className="tag-row">
                  {analytics.tags.map((tag) => (
                    <span key={tag} className="dna-tag">
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
          <Close close={close} />
        </div>

        {data && analytics ? (
          <>
            <dl className="wallet-stats five">
              <div>
                <dt>Account equity</dt>
                <dd>{money(analytics.totalEquity)}</dd>
                <small>
                  Pos {money(analytics.openValue)}
                  {data.balances
                    ? ` · Cash ${money(data.balances.totalCash)}`
                    : ""}
                </small>
              </div>
              <div>
                <dt>All-time PnL</dt>
                <dd
                  className={
                    attr!.economicPnl > 0
                      ? "up"
                      : attr!.economicPnl < 0
                        ? "down"
                        : ""
                  }
                >
                  {(attr!.economicPnl > 0 ? "+" : "") +
                    money(attr!.economicPnl)}
                </dd>
                <small>
                  Vol {money(attr!.volumeUsdc)} ·{" "}
                  {attr!.tradeCount.toLocaleString("en-US")} trades
                </small>
              </div>
              <div>
                <dt>Net deposits</dt>
                <dd className={cf!.houseMoney ? "up" : ""}>
                  {cf!.depositCount + cf!.withdrawalCount > 0
                    ? (cf!.netDeposited > 0 ? "+" : "") +
                      money(cf!.netDeposited)
                    : "—"}
                </dd>
                <small>
                  {cf!.depositCount > 0
                    ? `${money(cf!.totalDeposited)} in · ${money(cf!.totalWithdrawn)} out`
                    : "No cashflows"}
                </small>
              </div>
              <div>
                <dt>Cash-on-cash ROI</dt>
                <dd
                  className={
                    analytics.cashOnCashRoiPct != null
                      ? analytics.cashOnCashRoiPct >= 0
                        ? "up"
                        : "down"
                      : ""
                  }
                >
                  {analytics.cashOnCashRoiPct != null
                    ? (analytics.cashOnCashRoiPct > 0 ? "+" : "") +
                      analytics.cashOnCashRoiPct +
                      "%"
                    : "—"}
                </dd>
                <small>PnL / total deposited</small>
              </div>
              <div>
                <dt>Closed win rate</dt>
                <dd>
                  {analytics.winRatePct != null
                    ? analytics.winRatePct + "%"
                    : "—"}
                </dd>
                <small>
                  {analytics.wins + analytics.losses > 0
                    ? `${analytics.wins}W–${analytics.losses}L` +
                      (analytics.profitFactor
                        ? ` · PF ${analytics.profitFactor}`
                        : "")
                    : `${data.marketsTraded} markets traded`}
                </small>
              </div>
            </dl>

            <div className="tabs dossier-tabs">
              {(
                [
                  ["overview", "Overview"],
                  [
                    "deposits",
                    `Deposits (${cf!.depositCount + cf!.withdrawalCount})`,
                  ],
                  ["positions", `Open (${openPositions.length})`],
                  ["closed", `Closed (${closedPositions.length})`],
                ] as const
              ).map(([id, text]) => (
                <button
                  key={id}
                  aria-pressed={tab === id}
                  onClick={() => setTab(id)}
                >
                  {text}
                </button>
              ))}
            </div>

            <div key={tab} className="tab-content tab-stage">
              {tab === "overview" && (
                <div className="dossier-overview">
                  <EquityChart
                    points={data.equityCurve}
                    cashflows={data.cashflows}
                  />

                  <div className="dossier-grid">
                    <section className="subcard">
                      <h3>PnL attribution (all-time)</h3>
                      <dl className="attrib-list">
                        {[
                          ["Gross trading PnL", attr!.tradePnl],
                          ["Fees paid", attr!.feesPaid],
                          ["Maker rebates", attr!.makerRebate],
                          ["Taker rebates", attr!.takerRebate],
                          ["LP rewards", attr!.rewardIncome],
                          ["Balance yield", attr!.yieldIncome],
                          ["Net economic PnL", attr!.economicPnl],
                        ].map(([name, val]) => {
                          const numVal = Number(val);
                          const isTotal = name === "Net economic PnL";
                          return (
                            <div
                              key={String(name)}
                              className={isTotal ? "attrib-total" : ""}
                            >
                              <dt>{name}</dt>
                              <dd
                                className={
                                  "mono " +
                                  (numVal > 0
                                    ? "up"
                                    : numVal < 0
                                      ? "down"
                                      : "muted")
                                }
                              >
                                {numVal > 0 ? "+" : ""}
                                {dollars(numVal)}
                              </dd>
                            </div>
                          );
                        })}
                      </dl>
                    </section>

                    <section className="subcard">
                      <h3>Risk &amp; trading DNA</h3>
                      <dl className="dna-grid">
                        <div>
                          <dt>Peak PnL</dt>
                          <dd className="mono up">
                            {money(analytics.peakEquity)}
                          </dd>
                        </div>
                        <div>
                          <dt>Max drawdown</dt>
                          <dd className="mono down">
                            −{money(analytics.maxDrawdownUsd)}
                          </dd>
                        </div>
                        <div>
                          <dt>Biggest single win</dt>
                          <dd className="mono up">+{money(data.biggestWin)}</dd>
                        </div>
                        <div>
                          <dt>Profitable days</dt>
                          <dd className="mono">
                            {analytics.profitableDaysPct != null
                              ? analytics.profitableDaysPct + "%"
                              : "—"}
                          </dd>
                        </div>
                        <div>
                          <dt>Avg entry odds</dt>
                          <dd className="mono">
                            {analytics.avgEntryPrice != null
                              ? pct(analytics.avgEntryPrice, 1)
                              : "—"}
                          </dd>
                        </div>
                        <div>
                          <dt>Median hold</dt>
                          <dd className="mono">
                            {formatHoldTime(analytics.medianHoldHours)}
                          </dd>
                        </div>
                      </dl>

                      {analytics.avgEntryPrice !== null && (
                        <div className="dna-bar-block">
                          <div className="dna-bar-labels">
                            <span>
                              Longshots &lt;25¢ ({analytics.longshotPct}%)
                            </span>
                            <span>Mid ({analytics.midPct}%)</span>
                            <span>Favs &gt;75¢ ({analytics.favoritePct}%)</span>
                          </div>
                          <div className="sector-bar">
                            <span
                              style={{
                                width: analytics.longshotPct + "%",
                                background: "var(--compare)",
                              }}
                            />
                            <span
                              style={{
                                width: analytics.midPct + "%",
                                background: "var(--series)",
                              }}
                            />
                            <span
                              style={{
                                width: analytics.favoritePct + "%",
                                background: "var(--up)",
                              }}
                            />
                          </div>
                        </div>
                      )}

                      {data.balances && (
                        <div className="cash-breakdown">
                          <span className="muted">Live Polygon dry powder</span>
                          <span className="mono">
                            pUSD {money(data.balances.pusd)} · USDC.e{" "}
                            {money(data.balances.usdce)} · USDC{" "}
                            {money(data.balances.usdc)}
                          </span>
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              )}

              {tab === "deposits" && (
                <DepositsTab
                  wallet={wallet}
                  cashflows={data.cashflows}
                  summary={cf!}
                />
              )}
              {tab === "positions" && <PositionsTable rows={openPositions} />}
              {tab === "closed" && (
                <PositionsTable rows={closedPositions} closed />
              )}
            </div>
          </>
        ) : loading ? (
          <div className="skeleton-stack" aria-busy="true">
            <div className="skeleton-row tall" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
          </div>
        ) : fallbackPos.data ? (
          <>
            <dl className="wallet-stats">
              <div>
                <dt>Open positions</dt>
                <dd>{openPositions.length}</dd>
              </div>
              <div>
                <dt>Portfolio value</dt>
                <dd>{money(fallbackSummary.totalValue)}</dd>
              </div>
              <div>
                <dt>Unrealized PnL</dt>
                <dd className={fallbackSummary.totalPnl >= 0 ? "up" : "down"}>
                  {(fallbackSummary.totalPnl > 0 ? "+" : "") +
                    money(fallbackSummary.totalPnl)}
                </dd>
              </div>
              <div>
                <dt>Weighted ROI</dt>
                <dd>
                  {fallbackSummary.roi == null
                    ? "—"
                    : fallbackSummary.roi.toFixed(1) + "%"}
                </dd>
              </div>
            </dl>
            <PositionsTable rows={openPositions} />
          </>
        ) : (
          <div className="empty">
            <p>Unable to load wallet dossier</p>
            <button className="control" onClick={() => profile.refetch()}>
              Retry
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
