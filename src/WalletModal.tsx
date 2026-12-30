import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Star,
  Wallet,
} from "lucide-react";
import {
  useWalletPositions,
  type useWalletProfile,
  type CashflowEvent,
  type CashflowSummary,
  type EquityPoint,
  type PayoutEvent,
  type PayoutType,
  type PnlAttribution,
  type WalletPosition,
  type WalletProfile,
} from "./api";
import {
  clock,
  closestPoint,
  date,
  day,
  dollars,
  download,
  formatOdds,
  money,
  pct,
  shortWallet,
  type Market,
  type OddsFormat,
} from "./market";
import { MarketLink, type OpenMarket } from "./MarketLink";
import {
  analyzeTrader,
  buildDailyFeeStats,
  dailyFeeExport,
  feeLedger,
  formatHoldTime,
  minEdgeSample,
  openTotals,
  percentageParts,
  runningNet,
  type DailyFeeRow,
  type FeeRewardsSummary,
  type TraderAnalytics,
} from "./traderAnalytics";
import { trackedLimit } from "./savedWallets";
import { chartPointer, useChartWidth } from "./chartPointer";
import { Close, Modal, Segments } from "./ui";

function chartKey(
  current: number,
  count: number,
  select: (index: number) => void,
) {
  return (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "Home") select(0);
    else if (e.key === "End") select(count - 1);
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown")
      select(Math.max(0, current - 1));
    else if (e.key === "ArrowRight" || e.key === "ArrowUp")
      select(Math.min(count - 1, current + 1));
    else return;
    e.preventDefault();
  };
}

const unknown = "—";
const moneyOr = (value: number | null | undefined) =>
  value == null ? unknown : money(value);
const oddsOr = (value: number | null, format: OddsFormat) =>
  value === null ? unknown : formatOdds(value, format);
const signedMoney = (value: number | null | undefined) =>
  value == null ? unknown : (value > 0 ? "+" : "") + money(value);

function EquityChart({
  points,
  cashflows,
}: {
  points: EquityPoint[];
  cashflows: CashflowEvent[];
}) {
  const [mode, setMode] = useState<"pnl" | "cashflow">("pnl");
  const { ref, width: W } = useChartWidth();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const series = useMemo(() => {
    if (mode === "pnl") {
      return points.flatMap((pt, i) =>
        pt.economicPnl === null
          ? []
          : {
              timestamp: pt.timestamp,
              value: pt.economicPnl,
              afterGap: i > 0 && points[i - 1].economicPnl === null,
              sub:
                "Realized " +
                moneyOr(pt.realizedPnl) +
                " · Vol " +
                moneyOr(pt.volumeUsdc),
            },
      );
    }
    return runningNet(cashflows).map(({ event, net }) => ({
      timestamp: event.timestamp,
      value: net,
      afterGap: false,
      sub:
        (event.type === "DEPOSIT" ? "Deposit +" : "Withdraw −") +
        money(event.amount),
    }));
  }, [mode, points, cashflows]);

  const geom = useMemo(() => {
    if (series.length < 2) return null;
    const H = 168;
    const padR = 72;
    const padB = 22;
    const plotW = W - padR;
    const plotH = H - padB - 10;
    let minV = 0;
    let maxV = 0;
    for (const s of series) {
      if (s.value < minV) minV = s.value;
      if (s.value > maxV) maxV = s.value;
    }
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
          (i && !s.afterGap ? "L" : "M") +
          x(s.timestamp).toFixed(1) +
          " " +
          y(s.value).toFixed(1),
      )
      .join("");
    const zeroY = y(0);
    const last = series.at(-1)!;
    // An unknown reading breaks the line, and a broken line encloses no area.
    const area = series.some((s) => s.afterGap)
      ? ""
      : path +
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
  }, [series, W]);

  const activeIndex =
    hoverIdx !== null && series[hoverIdx] ? hoverIdx : series.length - 1;
  const active = series[activeIndex];
  const activeDate = active
    ? date(active.timestamp, true) +
      (mode === "cashflow" ? " " + clock(active.timestamp) : "")
    : "";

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
                · {activeDate} UTC · {active.sub}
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
          role="slider"
          aria-label={
            mode === "pnl" ? "Economic PnL history" : "Net deposit history"
          }
          aria-valuemin={0}
          aria-valuemax={series.length - 1}
          aria-valuenow={activeIndex}
          aria-valuetext={activeDate + " UTC · " + dollars(active.value)}
          tabIndex={0}
          onKeyDown={chartKey(activeIndex, series.length, setHoverIdx)}
          ref={ref}
          viewBox={`0 0 ${geom.W} ${geom.H}`}
          {...chartPointer((x) => {
            if (x === null) return setHoverIdx(null);
            setHoverIdx(closestPoint(series, x, (p) => geom.x(p.timestamp)));
          })}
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
                pointerEvents="none"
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
            {date(geom.startT, W > 300)}
          </text>
          <text x={geom.plotW - 4} y={geom.H - 4} textAnchor="end">
            {date(geom.endT, W > 300)}
          </text>
        </svg>
      ) : (
        <p className="muted">Not enough historical points to plot curve.</p>
      )}
    </div>
  );
}

const PAYOUT_LABELS: Record<PayoutType, { label: string; cls: string }> = {
  REWARD: { label: "LP reward", cls: "up" },
  MAKER_REBATE: { label: "Maker rebate", cls: "accent" },
  TAKER_REBATE: { label: "Taker rebate", cls: "neutral" },
  YIELD: { label: "Yield", cls: "up" },
};

function isToday(dayTs: number) {
  return dayTs === Math.floor(Date.now() / (day * 1000)) * day;
}

function amountTone(value: number | null | undefined) {
  return !value ? "muted" : value > 0 ? "up" : "down";
}

const negated = (value: number | null) => (value === null ? null : -value);

function signedDollars(value: number | null | undefined) {
  if (value == null) return unknown;
  if (!value) return "$0.00";
  if (Math.abs(value) < 0.01)
    return (value > 0 ? "+" : "−") + "$" + Math.abs(value).toFixed(4);
  return (value > 0 ? "+" : "−") + dollars(Math.abs(value));
}

const DailyFeesChart = memo(function DailyFeesChart({
  days,
}: {
  days: DailyFeeRow[];
}) {
  const [mode, setMode] = useState<"burn" | "compare" | "cumulative">("burn");
  const [span, setSpan] = useState<14 | 30 | 90 | 0>(30);
  const { ref, width: W } = useChartWidth();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visible = useMemo(() => {
    if (!days.length) return days;
    const start = span === 0 ? 0 : days.at(-1)!.dayTs - (span - 1) * day;
    return days.filter(
      (d) =>
        d.dayTs >= start && (mode === "cumulative" || d.startTs === d.dayTs),
    );
  }, [days, span, mode]);

  const geom = useMemo(() => {
    if (!visible.length) return null;
    const H = 184;
    const padR = 72;
    const padT = 12;
    const padB = 22;
    const plotW = W - padR;
    const plotH = H - padT - padB;
    const n = visible.length;
    const step = plotW / n;
    const barW = Math.min(28, step * (n > 60 ? 0.78 : 0.66));
    const cx = (i: number) => i * step + step / 2;

    let hasCredits = false;
    let maxBurn = 0.01;
    let maxSide = 0.01;
    let maxCum = 1;
    for (const d of visible) {
      if ((d.feesBurned ?? 0) < 0) hasCredits = true;
      const absBurn = Math.abs(d.feesBurned ?? 0);
      const absInc = Math.abs(d.totalIncentives ?? 0);
      if (absBurn > maxBurn) maxBurn = absBurn;
      if (absBurn > maxSide) maxSide = absBurn;
      if (absInc > maxSide) maxSide = absInc;
      if ((d.cumFeesBurned ?? 0) > maxCum) maxCum = d.cumFeesBurned!;
      if ((d.cumIncentives ?? 0) > maxCum) maxCum = d.cumIncentives!;
    }

    const zeroY = padT + plotH / 2;
    const baseY = padT + plotH;
    const burnH = (v: number | null) =>
      v ? Math.max(1.5, (Math.abs(v) / maxBurn) * plotH) : 0;
    const sideH = (v: number | null) =>
      v ? Math.max(1.5, (Math.abs(v) / maxSide) * (plotH / 2)) : 0;
    const cumY = (v: number) => padT + (1 - v / maxCum) * plotH;

    // An unknown reading breaks the line instead of dropping it to zero.
    const cumulativePath = (key: "cumFeesBurned" | "cumIncentives") => {
      let pen = "M";
      let path = "";
      visible.forEach((d, i) => {
        const value = d[key];
        if (value === null) {
          pen = "M";
          return;
        }
        path += pen + cx(i).toFixed(1) + " " + cumY(value).toFixed(1);
        pen = "L";
      });
      return path;
    };

    return {
      W,
      H,
      padT,
      plotW,
      plotH,
      n,
      step,
      barW,
      cx,
      maxBurn,
      hasCredits,
      maxSide,
      maxCum,
      zeroY,
      baseY,
      burnH,
      sideH,
      cumY,
      cumBurnPath: cumulativePath("cumFeesBurned"),
      cumIncPath: cumulativePath("cumIncentives"),
    };
  }, [visible, W]);

  const activeIndex =
    hoverIdx !== null && visible[hoverIdx] ? hoverIdx : visible.length - 1;
  const active = visible[activeIndex];

  return (
    <div className="dossier-chart-card">
      <div className="dossier-chart-head fee-chart-head">
        <div>
          <span className="muted">
            {active
              ? date(active.dayTs, true) +
                (active.isPartialDay
                  ? isToday(active.dayTs)
                    ? " · Today (UTC)"
                    : " · Partial (UTC)"
                  : " (UTC)")
              : "Daily fees burned"}
          </span>
          {active && (
            <strong className="mono fee-readout">
              {mode === "burn" && (
                <>
                  <span className={amountTone(negated(active.feesBurned))}>
                    {signedDollars(negated(active.feesBurned))}
                  </span>
                  <small className="muted">
                    {" "}
                    {(active.feesBurned ?? 0) < 0 ? "net refund" : "burned"} ·
                    Vol {moneyOr(active.volumeUsdc)}
                    {active.tradeCount
                      ? ` · ${active.tradeCount.toLocaleString("en-US")} ${active.tradeCount === 1 ? "trade" : "trades"}`
                      : ""}
                    {active.effectiveFeeBps !== null
                      ? ` · ${active.effectiveFeeBps.toFixed(1)} bps`
                      : ""}
                  </small>
                </>
              )}
              {mode === "compare" && (
                <>
                  <span className={amountTone(negated(active.feesBurned))}>
                    {signedDollars(negated(active.feesBurned))}
                  </span>
                  <small className="muted">
                    {" "}
                    {(active.feesBurned ?? 0) < 0 ? "net refund" : "burn"}{" "}
                    ·{" "}
                  </small>
                  <span className={amountTone(active.totalIncentives)}>
                    {signedDollars(active.totalIncentives)}
                  </span>
                  <small className="muted"> incentives · Net </small>
                  <span className={amountTone(active.netFeeImpact)}>
                    {signedDollars(active.netFeeImpact)}
                  </span>
                </>
              )}
              {mode === "cumulative" && (
                <>
                  <span className="down">
                    {active.cumFeesBurned === null
                      ? unknown
                      : "−" + dollars(active.cumFeesBurned)}
                  </span>
                  <small className="muted"> cum. burned · </small>
                  <span className="up">
                    {signedDollars(active.cumIncentives)}
                  </span>
                  <small className="muted"> cum. incentives</small>
                </>
              )}
            </strong>
          )}
        </div>
        <div className="fee-chart-controls">
          <Segments<"burn" | "compare" | "cumulative">
            label="Fee chart mode"
            items={[
              ["burn", "Daily burn"],
              ["compare", "vs Incentives"],
              ["cumulative", "Cumulative"],
            ]}
            selected={mode}
            select={(m) => {
              setMode(m);
              setHoverIdx(null);
            }}
          />
          <Segments<14 | 30 | 90 | 0>
            label="Fee chart window"
            items={[
              [14, "14D"],
              [30, "30D"],
              [90, "90D"],
              [0, "All"],
            ]}
            selected={span}
            select={(s) => {
              setSpan(s);
              setHoverIdx(null);
            }}
          />
        </div>
      </div>

      {geom ? (
        <svg
          className="equity-svg fee-svg"
          role="slider"
          aria-label="Daily fees and rewards"
          aria-valuemin={0}
          aria-valuemax={geom.n - 1}
          aria-valuenow={activeIndex}
          aria-valuetext={
            date(active.dayTs, true) +
            " UTC · " +
            (mode === "cumulative"
              ? (active.cumFeesBurned === null
                  ? "Cumulative fees unknown, "
                  : dollars(active.cumFeesBurned) + " cumulative fees, ") +
                signedDollars(active.cumIncentives) +
                " cumulative rewards"
              : (active.feesBurned === null
                  ? "Fees unknown, "
                  : signedDollars(-active.feesBurned) +
                    (active.feesBurned < 0 ? " net refund, " : " fees, ")) +
                signedDollars(active.totalIncentives) +
                " rewards")
          }
          tabIndex={0}
          onKeyDown={chartKey(activeIndex, geom.n, setHoverIdx)}
          ref={ref}
          viewBox={`0 0 ${geom.W} ${geom.H}`}
          {...chartPointer((x) => {
            if (x === null) return setHoverIdx(null);
            setHoverIdx(
              Math.max(0, Math.min(geom.n - 1, Math.floor(x / geom.step))),
            );
          })}
        >
          {hoverIdx !== null && (
            <line
              x1={geom.cx(activeIndex)}
              x2={geom.cx(activeIndex)}
              y1={geom.padT}
              y2={geom.baseY}
              stroke="var(--wash)"
              strokeWidth={Math.min(36, Math.max(4, geom.step))}
              pointerEvents="none"
            />
          )}
          {mode === "burn" && (
            <>
              <line
                x1="0"
                x2={geom.plotW}
                y1={geom.padT}
                y2={geom.padT}
                className="gridline"
                strokeDasharray="2 4"
              />
              <line
                x1="0"
                x2={geom.plotW}
                y1={geom.padT + geom.plotH / 2}
                y2={geom.padT + geom.plotH / 2}
                className="gridline"
                strokeDasharray="2 4"
              />
              <line
                x1="0"
                x2={geom.plotW}
                y1={geom.baseY}
                y2={geom.baseY}
                className="gridline"
              />
              {visible.map((d, i) => {
                const h = geom.burnH(d.feesBurned);
                const isHover = i === activeIndex;
                return (
                  <rect
                    key={d.dayTs}
                    x={(geom.cx(i) - geom.barW / 2).toFixed(1)}
                    y={(geom.baseY - h).toFixed(1)}
                    width={geom.barW.toFixed(1)}
                    height={h.toFixed(1)}
                    rx={geom.barW >= 4 ? 2 : 0.5}
                    fill={(d.feesBurned ?? 0) < 0 ? "var(--up)" : "var(--down)"}
                    fillOpacity={
                      hoverIdx === null
                        ? isHover
                          ? 0.95
                          : 0.72
                        : isHover
                          ? 1
                          : 0.38
                    }
                  />
                );
              })}
              <text x={geom.W - 2} y={geom.padT + 4} textAnchor="end">
                {geom.hasCredits ? "" : "−"}
                {money(geom.maxBurn)}
              </text>
              <text
                x={geom.W - 2}
                y={geom.padT + geom.plotH / 2 + 4}
                textAnchor="end"
              >
                {geom.hasCredits ? "" : "−"}
                {money(geom.maxBurn / 2)}
              </text>
              <text x={geom.W - 2} y={geom.baseY} textAnchor="end">
                $0
              </text>
            </>
          )}

          {mode === "compare" && (
            <>
              <line
                x1="0"
                x2={geom.plotW}
                y1={geom.padT}
                y2={geom.padT}
                className="gridline"
                strokeDasharray="2 4"
              />
              <line
                x1="0"
                x2={geom.plotW}
                y1={geom.zeroY}
                y2={geom.zeroY}
                className="gridline"
              />
              <line
                x1="0"
                x2={geom.plotW}
                y1={geom.baseY}
                y2={geom.baseY}
                className="gridline"
                strokeDasharray="2 4"
              />
              {visible.map((d, i) => {
                const incentives = d.totalIncentives ?? 0;
                const incentivesH = geom.sideH(incentives);
                const fees = d.feesBurned ?? 0;
                const feesH = geom.sideH(fees);
                const split = incentives * fees < 0;
                const width = split ? geom.barW / 2 : geom.barW;
                const isHover = i === activeIndex;
                const op =
                  hoverIdx === null
                    ? isHover
                      ? 0.95
                      : 0.75
                    : isHover
                      ? 1
                      : 0.35;
                const x = geom.cx(i) - geom.barW / 2;
                return (
                  <g key={d.dayTs}>
                    {incentivesH > 0 && (
                      <rect
                        x={x}
                        y={
                          incentives > 0 ? geom.zeroY - incentivesH : geom.zeroY
                        }
                        width={width}
                        height={incentivesH}
                        rx={geom.barW >= 4 ? 1.5 : 0.5}
                        fill={incentives > 0 ? "var(--up)" : "var(--down)"}
                        fillOpacity={op}
                      />
                    )}
                    {feesH > 0 && (
                      <rect
                        x={split ? x + width : x}
                        y={fees < 0 ? geom.zeroY - feesH : geom.zeroY}
                        width={width}
                        height={feesH}
                        rx={geom.barW >= 4 ? 1.5 : 0.5}
                        fill={fees < 0 ? "var(--accent)" : "var(--down)"}
                        fillOpacity={op}
                      />
                    )}
                  </g>
                );
              })}
              <text x={geom.W - 2} y={geom.padT + 4} textAnchor="end">
                +{money(geom.maxSide)}
              </text>
              <text x={geom.W - 2} y={geom.zeroY + 4} textAnchor="end">
                $0
              </text>
              <text x={geom.W - 2} y={geom.baseY} textAnchor="end">
                −{money(geom.maxSide)}
              </text>
            </>
          )}

          {mode === "cumulative" && (
            <>
              <line
                x1="0"
                x2={geom.plotW}
                y1={geom.padT}
                y2={geom.padT}
                className="gridline"
                strokeDasharray="2 4"
              />
              <line
                x1="0"
                x2={geom.plotW}
                y1={geom.padT + geom.plotH / 2}
                y2={geom.padT + geom.plotH / 2}
                className="gridline"
                strokeDasharray="2 4"
              />
              <line
                x1="0"
                x2={geom.plotW}
                y1={geom.baseY}
                y2={geom.baseY}
                className="gridline"
              />
              {visible.every((d) => d.cumIncentives !== null) && (
                <path
                  d={
                    geom.cumIncPath +
                    `L${geom.cx(geom.n - 1).toFixed(1)} ${geom.baseY.toFixed(1)}H${geom.cx(0).toFixed(1)}Z`
                  }
                  fill="var(--up)"
                  fillOpacity="0.08"
                />
              )}
              {visible.every((d) => d.cumFeesBurned !== null) && (
                <path
                  d={
                    geom.cumBurnPath +
                    `L${geom.cx(geom.n - 1).toFixed(1)} ${geom.baseY.toFixed(1)}H${geom.cx(0).toFixed(1)}Z`
                  }
                  fill="var(--down)"
                  fillOpacity="0.08"
                />
              )}
              <path
                d={geom.cumIncPath}
                fill="none"
                stroke="var(--up)"
                strokeWidth="1.8"
              />
              <path
                d={geom.cumBurnPath}
                fill="none"
                stroke="var(--down)"
                strokeWidth="1.8"
              />
              {active && (
                <>
                  {active.cumIncentives !== null && (
                    <circle
                      cx={geom.cx(activeIndex)}
                      cy={geom.cumY(active.cumIncentives)}
                      r="3.5"
                      fill="var(--up)"
                      stroke="var(--panel)"
                      strokeWidth="2"
                    />
                  )}
                  {active.cumFeesBurned !== null && (
                    <circle
                      cx={geom.cx(activeIndex)}
                      cy={geom.cumY(active.cumFeesBurned)}
                      r="3.5"
                      fill="var(--down)"
                      stroke="var(--panel)"
                      strokeWidth="2"
                    />
                  )}
                </>
              )}
              <text x={geom.W - 2} y={geom.padT + 4} textAnchor="end">
                {money(geom.maxCum)}
              </text>
              <text
                x={geom.W - 2}
                y={geom.padT + geom.plotH / 2 + 4}
                textAnchor="end"
              >
                {money(geom.maxCum / 2)}
              </text>
              <text x={geom.W - 2} y={geom.baseY} textAnchor="end">
                $0
              </text>
            </>
          )}

          <text x="4" y={geom.H - 4} textAnchor="start">
            {date(visible[0].dayTs, W > 300)}
          </text>
          {visible.length >= 5 && W > 360 && (
            <text x={geom.plotW / 2} y={geom.H - 4} textAnchor="middle">
              {date(visible[Math.floor(visible.length / 2)].dayTs)}
            </text>
          )}
          {visible.length > 1 && (
            <text x={geom.plotW - 4} y={geom.H - 4} textAnchor="end">
              {date(visible.at(-1)!.dayTs, W > 300)}
            </text>
          )}
        </svg>
      ) : (
        <p className="muted">
          {days.length
            ? "No individual days in this window. Switch to Cumulative for the available snapshots."
            : "No daily fee history returned for this wallet."}
        </p>
      )}
      {geom?.hasCredits && mode !== "cumulative" && (
        <p className="muted">
          {mode === "burn" ? "Green" : "Blue"} bars show days when refunds
          exceeded fees.
        </p>
      )}
      {visible.some((d) => d.feesBurned === null) && (
        <p className="muted">
          The feed left out fees for some days, so they have no fee bar.
        </p>
      )}
    </div>
  );
});

function useLedgerRows<T>(entries: T[]) {
  const [limit, setLimit] = useState(200);
  return {
    rows: entries.slice(0, limit),
    more: limit < entries.length && (
      <button
        className="control ledger-more"
        onClick={() => setLimit((n) => n + 200)}
      >
        Show more ({limit} of {entries.length})
      </button>
    ),
  };
}

function FeesRewardsTab({
  wallet,
  summary,
  attribution,
  payouts,
  payoutsTruncated,
  payoutsUnavailable,
  historyUnavailable,
  takerTier,
  takerTierName,
  weightedVolume,
}: {
  wallet: string;
  summary: FeeRewardsSummary;
  attribution: PnlAttribution;
  payouts: PayoutEvent[];
  payoutsTruncated: boolean;
  payoutsUnavailable?: boolean;
  historyUnavailable?: boolean;
  takerTier?: number | null;
  takerTierName: string;
  weightedVolume?: number | null;
}) {
  const [view, setView] = useState<"daily" | "payouts">("daily");
  const [payoutFilter, setPayoutFilter] = useState<"ALL" | PayoutType>("ALL");

  const hasDays = summary.days.length > 0;
  const measuredDays = summary.days.filter(
    (d) => d.startTs === d.dayTs && d.feesBurned !== null,
  ).length;
  const everyDayMeasured =
    measuredDays > 0 && measuredDays === summary.days.length;
  const burned = summary.totalBurned ?? 0;
  const activeDaysDesc = useMemo(() => feeLedger(summary.days), [summary.days]);

  const payoutCounts = useMemo(() => {
    const counts: Record<PayoutType, number> = {
      REWARD: 0,
      MAKER_REBATE: 0,
      TAKER_REBATE: 0,
      YIELD: 0,
    };
    for (const p of payouts) counts[p.type] = (counts[p.type] ?? 0) + 1;
    return counts;
  }, [payouts]);

  const filteredPayouts = useMemo(
    () =>
      payoutFilter === "ALL"
        ? payouts
        : payouts.filter((p) => p.type === payoutFilter),
    [payouts, payoutFilter],
  );

  const dailyPage = useLedgerRows(activeDaysDesc);
  const payoutPage = useLedgerRows(filteredPayouts);

  const maxDailyBurn = useMemo(
    () => activeDaysDesc.reduce((m, d) => Math.max(m, d.feesBurned ?? 0), 1),
    [activeDaysDesc],
  );
  const maxPayout = useMemo(
    () => filteredPayouts.reduce((m, p) => Math.max(m, p.amount), 1),
    [filteredPayouts],
  );

  const { makerRebate, takerRebate, rewardIncome } = attribution;
  const { totalIncentives, netFeeImpact } = summary;
  const mix =
    makerRebate !== null &&
    takerRebate !== null &&
    rewardIncome !== null &&
    totalIncentives !== null &&
    totalIncentives > 0
      ? percentageParts([
          makerRebate,
          takerRebate,
          rewardIncome,
          Math.max(
            0,
            totalIncentives - makerRebate - takerRebate - rewardIncome,
          ),
        ])
      : null;
  const [makerPct, takerPct, lpPct, otherPct] = mix ?? [0, 0, 0, 0];

  function exportDailyCsv() {
    download(
      "daily-fees-" + wallet.slice(0, 10),
      dailyFeeExport(activeDaysDesc),
    );
  }

  function exportPayoutsCsv() {
    download("payouts-" + wallet.slice(0, 10), [
      ["Timestamp UTC", "Program", "Amount USDC", "Tx Hash"],
      ...filteredPayouts.map((p) => [
        new Date(p.timestamp * 1000).toISOString(),
        p.type,
        p.amount,
        p.txHash,
      ]),
    ]);
  }

  const tierLabel = takerTierName
    ? takerTier != null
      ? `${takerTierName} (T${takerTier})`
      : takerTierName
    : takerTier != null
      ? `Tier ${takerTier}`
      : "Standard";

  const { yieldIncome, referralIncome } = attribution;
  const sponsoredTotal =
    attribution.sponsoredIncome ??
    (rewardIncome === null || yieldIncome === null || referralIncome === null
      ? null
      : rewardIncome + yieldIncome + referralIncome);

  return (
    <div className="fees-tab">
      <dl className="deposit-kpis">
        <div>
          <dt>All-time fees burned</dt>
          <dd
            className={"mono " + (burned > 0 ? "down" : "")}
            title={signedDollars(negated(summary.totalBurned))}
          >
            {burned > 0 ? "−" + money(burned) : moneyOr(summary.totalBurned)}
          </dd>
          <dd className="stat-note">
            {hasDays
              ? `7d ${summary.burned7d === null ? "—" : money(-summary.burned7d)} · 30d ${summary.burned30d === null ? "—" : money(-summary.burned30d)}`
              : "No daily data"}
          </dd>
        </div>
        <div>
          <dt>Total incentives</dt>
          <dd
            className={"mono " + (totalIncentives ? "up" : "")}
            title={signedDollars(totalIncentives)}
          >
            {signedMoney(totalIncentives)}
          </dd>
          <dd className="stat-note">
            {summary.feeRecoveryPct !== null
              ? `${summary.feeRecoveryPct}% of fees recovered`
              : "Rebates + LP + Yield"}
          </dd>
        </div>
        <div>
          <dt>Net fee balance</dt>
          <dd
            className={"mono " + (netFeeImpact ? amountTone(netFeeImpact) : "")}
            title={signedDollars(netFeeImpact)}
          >
            {signedMoney(netFeeImpact)}
          </dd>
          <dd className="stat-note">
            {summary.effectiveFeeBps !== null
              ? `Eff. ${summary.effectiveFeeBps.toFixed(1)} bps`
              : "Incentives minus fees"}
            {summary.totalRefunded
              ? ` · Refunded ${money(summary.totalRefunded)}`
              : ""}
          </dd>
        </div>
        <div>
          <dt>Peak daily burn</dt>
          <dd
            className={"mono " + (summary.peakBurnDay ? "down" : "")}
            title={
              summary.peakBurnDay
                ? dollars(-summary.peakBurnDay.amount)
                : undefined
            }
          >
            {summary.peakBurnDay
              ? "−" + money(summary.peakBurnDay.amount)
              : everyDayMeasured
                ? "$0"
                : "—"}
          </dd>
          <dd className="stat-note">
            {summary.peakBurnDay
              ? `${date(summary.peakBurnDay.dayTs, true)} · avg ${money(summary.avgBurnPerActiveDay)}/d`
              : everyDayMeasured
                ? "No active fee days"
                : "No daily data"}
          </dd>
        </div>
      </dl>

      {summary.groupedPeriods > 0 && (
        <p className="sim-warn">
          Some daily snapshots are missing. The ledger groups those periods by
          date range. Daily bars, peaks and averages use individual days only.
        </p>
      )}
      {historyUnavailable ? (
        <p role="status">Daily history unavailable</p>
      ) : (
        <DailyFeesChart days={summary.days} />
      )}

      <div className="dossier-grid">
        <section className="subcard">
          <h3>Rewards, rebates &amp; fee ledger</h3>
          {mix && (
            <div className="dna-bar-block incentive-mix">
              <div className="dna-bar-labels">
                <span>Maker {makerPct}%</span>
                <span>Taker {takerPct}%</span>
                <span>LP {lpPct}%</span>
                {otherPct > 0 && <span>Other {otherPct}%</span>}
              </div>
              <div className="sector-bar">
                {makerPct > 0 && (
                  <span
                    style={{
                      width: makerPct + "%",
                      background: "var(--series)",
                    }}
                  />
                )}
                {takerPct > 0 && (
                  <span
                    style={{
                      width: takerPct + "%",
                      background: "var(--compare)",
                    }}
                  />
                )}
                {lpPct > 0 && (
                  <span
                    style={{ width: lpPct + "%", background: "var(--up)" }}
                  />
                )}
                {otherPct > 0 && (
                  <span
                    style={{
                      width: otherPct + "%",
                      background: "var(--muted)",
                    }}
                  />
                )}
              </div>
            </div>
          )}
          <dl className="attrib-list">
            <div>
              <dt>
                Maker rebates
                {payoutCounts.MAKER_REBATE > 0 && (
                  <span className="count-hint">
                    {" "}
                    · {payoutCounts.MAKER_REBATE}x
                  </span>
                )}
              </dt>
              <dd className={"mono " + amountTone(makerRebate)}>
                {signedDollars(makerRebate)}
              </dd>
            </div>
            <div>
              <dt>
                Taker rebates
                {payoutCounts.TAKER_REBATE > 0 && (
                  <span className="count-hint">
                    {" "}
                    · {payoutCounts.TAKER_REBATE}x
                  </span>
                )}
              </dt>
              <dd className={"mono " + amountTone(takerRebate)}>
                {signedDollars(takerRebate)}
              </dd>
            </div>
            <div>
              <dt>
                LP liquidity rewards
                {payoutCounts.REWARD > 0 && (
                  <span className="count-hint"> · {payoutCounts.REWARD}x</span>
                )}
              </dt>
              <dd className={"mono " + amountTone(rewardIncome)}>
                {signedDollars(rewardIncome)}
              </dd>
            </div>
            <div>
              <dt>
                Holding yield
                {payoutCounts.YIELD > 0 && (
                  <span className="count-hint"> · {payoutCounts.YIELD}x</span>
                )}
              </dt>
              <dd className={"mono " + amountTone(yieldIncome)}>
                {signedDollars(yieldIncome)}
              </dd>
            </div>
            {!!referralIncome && (
              <div>
                <dt>Referral income</dt>
                <dd className={"mono " + amountTone(referralIncome)}>
                  {signedDollars(referralIncome)}
                </dd>
              </div>
            )}
            {!!summary.totalRefunded && (
              <>
                <div>
                  <dt>Gross fees charged</dt>
                  <dd className="mono down">
                    {signedDollars(negated(summary.totalGrossFees))}
                  </dd>
                </div>
                <div>
                  <dt>Fee refunds credited</dt>
                  <dd className="mono up">+{dollars(summary.totalRefunded)}</dd>
                </div>
              </>
            )}
            <div>
              <dt>Net fees burned</dt>
              <dd className={"mono " + (burned > 0 ? "down" : "muted")}>
                {signedDollars(negated(summary.totalBurned))}
              </dd>
            </div>
            <div className="attrib-total">
              <dt>Net fee &amp; incentive balance</dt>
              <dd className={"mono " + amountTone(netFeeImpact)}>
                {signedDollars(netFeeImpact)}
              </dd>
            </div>
          </dl>
        </section>

        <section className="subcard">
          <h3>Fee tier &amp; program profile</h3>
          <dl className="dna-grid">
            <div>
              <dt>Taker VIP tier</dt>
              <dd className="mono">{tierLabel}</dd>
            </div>
            <div>
              <dt>30d weighted vol</dt>
              <dd
                className="mono"
                title={weightedVolume ? dollars(weightedVolume) : undefined}
              >
                {weightedVolume ? money(weightedVolume) : "—"}
              </dd>
            </div>
            <div>
              <dt>Effective fee rate</dt>
              <dd className="mono">
                {summary.effectiveFeeBps !== null
                  ? summary.effectiveFeeBps.toFixed(1) + " bps"
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>Active fee days</dt>
              <dd className="mono">
                {measuredDays > 0
                  ? `${summary.activeFeeDays} / ${measuredDays}d`
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>Avg burn / active day</dt>
              <dd
                className={
                  "mono " + (summary.avgBurnPerActiveDay > 0 ? "down" : "")
                }
              >
                {summary.avgBurnPerActiveDay > 0
                  ? "−" + money(summary.avgBurnPerActiveDay)
                  : everyDayMeasured
                    ? "$0"
                    : "—"}
              </dd>
            </div>
            <div>
              <dt>Sponsored income</dt>
              <dd className={"mono " + amountTone(sponsoredTotal)}>
                {signedMoney(sponsoredTotal)}
              </dd>
            </div>
            <div>
              <dt>Realized LP PnL</dt>
              <dd className={"mono " + amountTone(attribution.realizedLpPnl)}>
                {signedMoney(attribution.realizedLpPnl)}
              </dd>
            </div>
            <div>
              <dt>30d incentives</dt>
              <dd className={"mono " + amountTone(summary.incentives30d)}>
                {signedMoney(summary.incentives30d)}
              </dd>
            </div>
            <div>
              <dt>Share volume</dt>
              <dd className="mono">
                {attribution.shareVolume
                  ? attribution.shareVolume.toLocaleString("en-US", {
                      notation: "compact",
                      maximumFractionDigits: 2,
                    })
                  : "—"}
              </dd>
            </div>
          </dl>

          <div className="cash-breakdown">
            <span className="muted">Daily ledger audit</span>
            <span className="mono">
              {summary.days.length
                ? summary.days.length +
                  (summary.groupedPeriods
                    ? " UTC intervals · "
                    : " UTC days · ") +
                  (summary.reconciledDiffUsd === null
                    ? "some fees unknown"
                    : dollars(summary.reconciledDiffUsd) + " diff vs all-time")
                : "No daily data"}
            </span>
          </div>
        </section>
      </div>

      <div className="deposit-bar-row">
        <Segments<"daily" | "payouts">
          label="Fee ledger view"
          items={[
            [
              "daily",
              historyUnavailable
                ? "Daily breakdown"
                : `Daily breakdown (${activeDaysDesc.length})`,
            ],
            [
              "payouts",
              payoutsUnavailable
                ? "On-chain payouts"
                : `On-chain payouts (${payouts.length})`,
            ],
          ]}
          selected={view}
          select={setView}
        />
        <div className="fee-toolbar-right">
          {view === "payouts" && payouts.length > 0 && (
            <Segments<"ALL" | PayoutType>
              label="Payout program filter"
              items={[
                ["ALL", `All (${payouts.length})`],
                ["REWARD", `LP (${payoutCounts.REWARD})`],
                ["MAKER_REBATE", `Maker (${payoutCounts.MAKER_REBATE})`],
                ["TAKER_REBATE", `Taker (${payoutCounts.TAKER_REBATE})`],
                ["YIELD", `Yield (${payoutCounts.YIELD})`],
              ]}
              selected={payoutFilter}
              select={setPayoutFilter}
            />
          )}
          <button
            className="control"
            onClick={view === "daily" ? exportDailyCsv : exportPayoutsCsv}
            disabled={
              view === "daily"
                ? !activeDaysDesc.length
                : !filteredPayouts.length
            }
          >
            <Download size={14} />
            Export CSV
          </button>
        </div>
      </div>

      {view === "payouts" && payoutsTruncated && (
        <p className="sim-warn">
          Payout history is incomplete. Only the {payouts.length} payouts listed
          here are available.
        </p>
      )}

      {view === "daily" ? (
        historyUnavailable ? null : !activeDaysDesc.length ? (
          <div className="empty">
            <p>No daily fee or reward activity recorded for this wallet.</p>
          </div>
        ) : (
          <div
            className="scroll"
            key="daily"
            tabIndex={0}
            role="region"
            aria-label="Daily fees and rewards ledger"
          >
            <table className="compact-table fee-ledger-table">
              <thead>
                <tr>
                  <th>Date (UTC)</th>
                  <th>Fees burned</th>
                  <th>Maker</th>
                  <th>Taker</th>
                  <th>LP</th>
                  <th className="hide-sm">Yield</th>
                  <th>Net delta</th>
                  <th className="hide-sm">Volume</th>
                  <th className="hide-sm">Bps</th>
                </tr>
              </thead>
              <tbody>
                {dailyPage.rows.map((d) => (
                  <tr key={d.dayTs}>
                    <td className="mono">
                      {d.startTs < d.dayTs && <>{date(d.startTs, true)} – </>}
                      {date(d.dayTs, true)}
                      {d.isPartialDay && (
                        <span className="live-day-tag">
                          {isToday(d.dayTs) ? "Today" : "Partial"}
                        </span>
                      )}
                    </td>
                    <td
                      className="mono notional-cell"
                      title={
                        d.feesRefunded
                          ? `Gross ${signedDollars(negated(d.feesGross))} · Refunded ${signedDollars(d.feesRefunded)} · Net ${signedDollars(negated(d.feesBurned))}`
                          : signedDollars(negated(d.feesBurned))
                      }
                    >
                      {d.feesBurned !== null && d.feesBurned > 0 && (
                        <div
                          className="notional-bar down"
                          style={{
                            width:
                              Math.min(
                                100,
                                (d.feesBurned / maxDailyBurn) * 100,
                              ) + "%",
                          }}
                        />
                      )}
                      <span className={amountTone(negated(d.feesBurned))}>
                        {d.feesBurned ? signedDollars(-d.feesBurned) : unknown}
                      </span>
                    </td>
                    {[
                      d.makerRebate,
                      d.takerRebate,
                      d.lpReward,
                      d.yieldIncome,
                      d.netFeeImpact,
                    ].map((value, index) => (
                      <td
                        key={index}
                        className={
                          "mono " +
                          (index === 3 ? "hide-sm " : "") +
                          amountTone(value)
                        }
                      >
                        {value ? signedDollars(value) : unknown}
                      </td>
                    ))}
                    <td
                      className="mono hide-sm muted"
                      title={
                        d.volumeUsdc === null
                          ? undefined
                          : dollars(d.volumeUsdc)
                      }
                    >
                      {d.volumeUsdc ? money(d.volumeUsdc) : unknown}
                    </td>
                    <td className="mono hide-sm muted">
                      {d.effectiveFeeBps !== null
                        ? d.effectiveFeeBps.toFixed(1)
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {dailyPage.more}
          </div>
        )
      ) : payoutsUnavailable ? (
        <p role="status">Payout history unavailable</p>
      ) : !filteredPayouts.length ? (
        <div className="empty">
          <p>No recorded reward, rebate or yield payouts for this filter.</p>
        </div>
      ) : (
        <div
          className="scroll"
          key={payoutFilter}
          tabIndex={0}
          role="region"
          aria-label="On-chain payout history"
        >
          <table className="compact-table cashflow-table">
            <thead>
              <tr>
                <th>Date (UTC)</th>
                <th>Program</th>
                <th>Amount</th>
                <th>Polygon tx</th>
              </tr>
            </thead>
            <tbody>
              {payoutPage.rows.map((ev, i) => {
                const meta = PAYOUT_LABELS[ev.type] ?? {
                  label: ev.type,
                  cls: "neutral",
                };
                return (
                  <tr key={ev.txHash + ":" + ev.timestamp + ":" + i}>
                    <td className="mono">
                      {date(ev.timestamp, true)}{" "}
                      {clock(ev.timestamp).slice(0, 5)}
                    </td>
                    <td>
                      <span className={"badge " + meta.cls}>{meta.label}</span>
                    </td>
                    <td
                      className="mono notional-cell"
                      title={dollars(ev.amount)}
                    >
                      <div
                        className="notional-bar up"
                        style={{
                          width:
                            Math.min(100, (ev.amount / maxPayout) * 100) + "%",
                        }}
                      />
                      <span className="up">+{dollars(ev.amount)}</span>
                    </td>
                    <td>
                      {ev.txHash ? (
                        <a
                          className="inline-link mono"
                          href={
                            "https://polygonscan.com/tx/" +
                            encodeURIComponent(ev.txHash)
                          }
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
                );
              })}
            </tbody>
          </table>
          {payoutPage.more}
        </div>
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
  summary: CashflowSummary;
}) {
  const [filter, setFilter] = useState<"ALL" | "DEPOSIT" | "WITHDRAWAL">("ALL");

  const withRunning = useMemo(
    () =>
      runningNet(cashflows)
        .map(({ event, net }) => ({
          ...event,
          runningNet: summary.truncated ? null : net,
        }))
        .reverse(),
    [cashflows, summary.truncated],
  );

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
      ...rows.map((e) => [
        new Date(e.timestamp * 1000).toISOString(),
        e.type,
        e.amount,
        e.runningNet === null ? null : Number(e.runningNet.toFixed(2)),
        e.txHash,
      ]),
    ]);
  }

  const cashflowPage = useLedgerRows(rows);
  const maxFlow = Math.max(
    1,
    summary.largestDeposit,
    summary.largestWithdrawal,
  );

  return (
    <div className="deposits-tab">
      <dl className="deposit-kpis">
        <div>
          <dt>{summary.truncated ? "Deposits shown" : "Total deposited"}</dt>
          <dd className="mono up">{money(summary.totalDeposited)}</dd>
          <dd className="stat-note">
            {summary.depositCount} deposits · avg {money(summary.avgDeposit)}
          </dd>
        </div>
        <div>
          <dt>{summary.truncated ? "Withdrawals shown" : "Total withdrawn"}</dt>
          <dd className="mono down">{money(summary.totalWithdrawn)}</dd>
          <dd className="stat-note">
            {summary.withdrawalCount} withdrawals · max{" "}
            {money(summary.largestWithdrawal)}
          </dd>
        </div>
        <div>
          <dt>{summary.truncated ? "Recent net flow" : "Net capital flow"}</dt>
          <dd className={"mono " + (summary.houseMoney ? "up" : "")}>
            {summary.netDeposited > 0 ? "+" : ""}
            {money(summary.netDeposited)}
          </dd>
          <dd className="stat-note">
            {summary.houseMoney
              ? "Deposits recovered"
              : summary.truncated
                ? "Loaded transfers only"
                : "Deposits minus withdrawals"}
          </dd>
        </div>
        <div>
          <dt>
            {summary.truncated ? "Earliest shown deposit" : "First deposit"}
          </dt>
          <dd className="mono">
            {summary.firstDepositAt ? date(summary.firstDepositAt, true) : "—"}
          </dd>
          <dd className="stat-note">
            {summary.lastDepositAt
              ? "Latest " + date(summary.lastDepositAt, true)
              : "No recorded deposits"}
          </dd>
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
        <button className="control" onClick={exportCsv} disabled={!rows.length}>
          <Download size={14} />
          Export CSV
        </button>
      </div>

      {summary.truncated && (
        <p className="sim-warn">
          {summary.skipped
            ? `${summary.skipped} ${summary.skipped === 1 ? "transfer has" : "transfers have"} an unreadable amount or date. Totals cover only the ${cashflows.length} listed here.`
            : `Funding totals cover only the latest ${cashflows.length} transactions.`}
        </p>
      )}

      {!rows.length ? (
        <div className="empty">
          <p>
            {filter === "ALL"
              ? "No recorded transfers for this wallet."
              : "No transfers match this filter."}
          </p>
        </div>
      ) : (
        <div
          className="scroll"
          key={filter}
          tabIndex={0}
          role="region"
          aria-label="Deposit and withdrawal history"
        >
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
              {cashflowPage.rows.map((ev, i) => (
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
                  <td className="running-net mono muted">
                    {ev.runningNet === null
                      ? "—"
                      : (ev.runningNet > 0 ? "+" : "") + money(ev.runningNet)}
                  </td>
                  <td>
                    {ev.txHash ? (
                      <a
                        className="inline-link mono"
                        href={
                          "https://polygonscan.com/tx/" +
                          encodeURIComponent(ev.txHash)
                        }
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
          {cashflowPage.more}
        </div>
      )}
    </div>
  );
}

type MarketAccess = {
  oddsFormat: OddsFormat;
  byCondition: ReadonlyMap<string, Market>;
  openMarket: OpenMarket;
};

function PositionsTable({
  rows,
  closed = false,
  oddsFormat,
  byCondition,
  openMarket,
}: {
  rows: WalletPosition[];
  closed?: boolean;
} & MarketAccess) {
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
    <div
      className="scroll"
      tabIndex={0}
      role="region"
      aria-label={closed ? "Closed positions" : "Open positions"}
    >
      <table
        className={"compact-table positions-table" + (closed ? " closed" : "")}
      >
        <thead>
          <tr>
            <th>Market</th>
            <th>Side</th>
            <th>Shares</th>
            <th>Entry</th>
            <th>{closed ? "Hold" : "Now"}</th>
            {!closed && <th>Value</th>}
            <th>{closed ? "Total PnL" : "Unrealized PnL"}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((pos) => {
            const holdH =
              pos.firstEntryAt &&
              pos.lastEventAt &&
              pos.lastEventAt > pos.firstEntryAt
                ? (pos.lastEventAt - pos.firstEntryAt) / 3600
                : null;
            return (
              <tr
                key={
                  pos.tokenId ||
                  (pos.conditionId || pos.title) + ":" + pos.outcome
                }
              >
                <td className="cell-title">
                  <MarketLink
                    condition={
                      // A redeemable position belongs to a resolved market.
                      pos.status === "REDEEMABLE" ? "" : pos.conditionId
                    }
                    event={pos.eventSlug}
                    title={pos.title}
                    local={byCondition.get(pos.conditionId.toLowerCase())}
                    open={openMarket}
                  >
                    {pos.title}
                  </MarketLink>
                  {pos.status === "REDEEMABLE" && (
                    <small
                      className="position-status"
                      title="The market has resolved and the shares have not been redeemed yet"
                    >
                      Redeemable
                    </small>
                  )}
                </td>
                <td className="pos-side">
                  {pos.outcome ? (
                    <span
                      className={
                        "badge " +
                        (pos.outcome.toLowerCase() === "no" ? "down" : "up")
                      }
                    >
                      {pos.outcome}
                    </span>
                  ) : (
                    unknown
                  )}
                </td>
                <td className="mono pos-shares">
                  {pos.size?.toLocaleString("en-US", {
                    maximumFractionDigits: 1,
                  }) ?? unknown}
                </td>
                <td className="mono pos-entry">
                  {oddsOr(pos.avgPrice, oddsFormat)}
                </td>
                <td className="mono pos-now">
                  {closed
                    ? formatHoldTime(holdH)
                    : oddsOr(pos.currentPrice, oddsFormat)}
                </td>
                {!closed && (
                  <td className="mono pos-value" title={dollars(pos.value)}>
                    {money(pos.value)}
                  </td>
                )}
                <td
                  className={
                    "mono pos-pnl " + (pos.pnl ? amountTone(pos.pnl) : "")
                  }
                >
                  {signedMoney(pos.pnl)}
                  {pos.pnlPct !== null && (
                    <span className="muted">
                      {" "}
                      ({pos.pnlPct > 0 ? "+" : ""}
                      {pos.pnlPct.toFixed(1)}%)
                    </span>
                  )}
                  {pos.pnlBasis === "realized" && (
                    <small
                      className="position-status"
                      title="The feed reported only the realized part of this result"
                    >
                      Realized only
                    </small>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Whether the closed list stops short of the wallet's first result. */
const cutOff = (data: WalletProfile) =>
  data.closedTruncated &&
  (!data.closedSkipped || data.closedSince != null || data.closedEdgeUnknown);

function DataCoverage({
  data,
  analytics,
  updatedAt,
}: {
  data: WalletProfile;
  analytics: TraderAnalytics;
  updatedAt: number;
}) {
  const { closedSample: sample, edgeScore, edgeParts } = analytics;
  const positions = (n: number) =>
    `${n.toLocaleString("en-US")} ${n === 1 ? "position" : "positions"}`;
  const period = data.closedUnavailable
    ? "Closed positions unavailable"
    : data.closedEdgeUnknown
      ? "Unknown. The feed cut the list off and some dates are missing"
      : sample.from === null
        ? "No dated results"
        : `${date(sample.from, true)} – ${date(sample.to, true)}`;
  const { attribution, equityCurve } = data;
  const skipped = data.closedSkipped ?? 0;
  const gaps = [
    cutOff(data) && "older closed positions",
    skipped > 0 &&
      `${skipped} unreadable closed ${skipped === 1 ? "position" : "positions"}`,
    sample.unscored > 0 &&
      `PnL of ${sample.unscored} closed ${sample.unscored === 1 ? "position" : "positions"}`,
    data.closedUnavailable && "closed positions",
    data.openTruncated && "some open positions",
    data.openUnavailable && "open positions",
    data.cashflowSummary.unavailable
      ? "transfers"
      : data.cashflowSummary.truncated && "some transfers",
    data.payoutsUnavailable
      ? "payouts"
      : data.payoutsTruncated && "some payouts",
    attribution.economicPnl === null && "all-time PnL",
    attribution.feesPaid === null && "all-time fees",
    data.historyUnavailable
      ? "daily PnL"
      : equityCurve.some((p) => p.economicPnl === null) && "some daily PnL",
    !data.historyUnavailable &&
      equityCurve.some((p) => p.feesPaid === null) &&
      "some daily fees",
  ].filter(Boolean);

  return (
    <details className="coverage">
      <summary>
        <ChevronRight size={14} />
        <b>Data coverage</b>
        <span className="muted">
          {positions(sample.decided)} decided ·{" "}
          {gaps.length ? "Partial history" : "Full history"}
        </span>
      </summary>
      <dl>
        <div>
          <dt>Closed results from</dt>
          <dd>{period}</dd>
        </div>
        <div>
          <dt>In win rate and profit factor</dt>
          <dd>{positions(sample.decided)}</dd>
        </div>
        <div>
          <dt>Closed at exactly $0</dt>
          <dd>{positions(sample.neutral)}</dd>
        </div>
        {sample.unscored > 0 && (
          <div>
            <dt>No PnL reported</dt>
            <dd>{positions(sample.unscored)}</dd>
          </div>
        )}
        {sample.excluded > 0 && (
          <div>
            <dt>Left out at the edge of the loaded period</dt>
            <dd>{positions(sample.excluded)}</dd>
          </div>
        )}
        <div>
          <dt>Missing</dt>
          <dd>{gaps.length ? gaps.join(", ") : "Nothing"}</dd>
        </div>
        <div>
          <dt>Updated</dt>
          <dd>
            {date(updatedAt, true)} {clock(updatedAt)} UTC
          </dd>
        </div>
      </dl>
      {edgeScore === null ? (
        <p className="muted">
          {attribution.economicPnl === null
            ? "The edge score needs the all-time PnL, which the feed left out."
            : `The edge score needs ${minEdgeSample} decided positions from a known period. This wallet has ${sample.decided}.`}
        </p>
      ) : (
        <>
          <p>
            Edge score {edgeScore}/100 from {positions(sample.decided)}. Short
            records count for less.
          </p>
          <ul className="edge-parts">
            {edgeParts
              .filter((part) => part.points !== 0)
              .map(({ label, points }) => (
                <li key={label}>
                  {label}{" "}
                  <b className="mono">
                    {points > 0 ? "+" : "−"}
                    {Math.abs(points)}
                  </b>
                </li>
              ))}
          </ul>
        </>
      )}
    </details>
  );
}

type WalletTab = "overview" | "fees" | "deposits" | "positions" | "closed";

export function WalletModal({
  wallet,
  profile,
  label,
  onViewed,
  tracked,
  trackingFull,
  toggleTracked,
  close,
  ...access
}: {
  wallet: string;
  profile: ReturnType<typeof useWalletProfile>;
  label?: string;
  onViewed?: (wallet: string, name: string) => void;
  tracked: boolean;
  trackingFull: boolean;
  toggleTracked: (wallet: string, name: string) => boolean;
  close: () => void;
} & MarketAccess) {
  const [copied, setCopied] = useState(false);
  const [refused, setRefused] = useState(false);
  const copyTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  // The history entry remembers the tab, so Back from a market returns to it.
  const [tab, setTab] = useState<WalletTab>(
    () => history.state?.walletTab ?? "overview",
  );
  function selectTab(next: WalletTab) {
    setTab(next);
    history.replaceState({ ...history.state, walletTab: next }, "");
  }
  const result = profile.data;
  const data =
    result?.wallet?.toLowerCase() === wallet.toLowerCase() &&
    result.attribution &&
    result.cashflowSummary &&
    Array.isArray(result.openPositions) &&
    Array.isArray(result.closedPositions) &&
    Array.isArray(result.cashflows) &&
    Array.isArray(result.equityCurve)
      ? result
      : undefined;
  // Fallback to lightweight positions endpoint if full profile fails.
  const fallbackPos = useWalletPositions(
    !data && !profile.isPending ? wallet : null,
  );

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

  const feeSummary = useMemo(() => {
    if (!data || tab !== "fees") return null;
    return buildDailyFeeStats(
      data.historyUnavailable ? [] : data.equityCurve,
      data.attribution,
    );
  }, [data, tab]);

  const fallbackSummary = useMemo(
    () => openTotals(openPositions),
    [openPositions],
  );

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(wallet);
      setCopied(true);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Wallet address", wallet);
    }
  }

  const displayName =
    data?.name && !data.name.startsWith("0x")
      ? data.name
      : label || data?.name || shortWallet(wallet);

  useEffect(() => {
    if (data?.wallet) onViewed?.(wallet, displayName);
  }, [data?.wallet, wallet, displayName, onViewed]);

  const attr = data?.attribution;
  const cf = data?.cashflowSummary;
  const canChartDeposits =
    !cf?.truncated && !cf?.unavailable && (data?.cashflows.length ?? 0) >= 2;
  const loading = profile.isPending || fallbackPos.isLoading;
  const hasOpenValue =
    data?.openValue != null || (!data?.openTruncated && !data?.openUnavailable);
  const equityBalances = hasOpenValue ? data?.balances : null;
  const hasPnlCurve =
    !data?.historyUnavailable &&
    data?.equityCurve.some((point) => point.economicPnl !== null);
  const incomplete = data?.partial || profile.isRefetchError;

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
                {analytics && !incomplete && analytics.edgeScore !== null && (
                  <span
                    className={
                      "edge-pill " +
                      (analytics.edgeScore >= 65
                        ? "up"
                        : analytics.edgeScore <= 35
                          ? "down"
                          : "")
                    }
                    title={`Estimate from ${analytics.closedSample.decided} decided positions. The parts are listed under Data coverage.`}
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
                {!!data?.views && (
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
          <button
            className={"icon star " + (tracked ? "saved" : "")}
            aria-label={(tracked ? "Stop tracking " : "Track ") + displayName}
            aria-pressed={tracked}
            title={tracked ? "Stop tracking" : "Track wallet"}
            onClick={() => {
              setRefused(!toggleTracked(wallet, displayName));
            }}
          >
            <Star fill={tracked ? "currentColor" : "none"} />
          </button>
          <Close close={close} />
        </div>

        <div role="status">
          {refused && trackingFull && (
            <p className="notice">
              All {trackedLimit} places for tracked wallets are taken. Remove
              one on the Watchlist to track this wallet.
            </p>
          )}
        </div>

        {data && analytics ? (
          <>
            <dl className="wallet-stats five">
              <div>
                <dt>
                  {equityBalances
                    ? "Account equity"
                    : hasOpenValue
                      ? "Open value"
                      : "Positions shown"}
                </dt>
                <dd>
                  {equityBalances
                    ? money(analytics.totalEquity)
                    : !hasOpenValue && data.openUnavailable
                      ? "—"
                      : money(analytics.openValue)}
                </dd>
                <dd className="stat-note">
                  {equityBalances
                    ? `Pos ${money(analytics.openValue)} · Cash ${money(equityBalances.totalCash)}`
                    : !hasOpenValue
                      ? "Portfolio value unavailable"
                      : "Cash unavailable"}
                </dd>
              </div>
              <div>
                <dt>All-time PnL</dt>
                <dd
                  className={
                    attr!.economicPnl ? amountTone(attr!.economicPnl) : ""
                  }
                >
                  {signedMoney(attr!.economicPnl)}
                </dd>
                <dd className="stat-note">
                  Vol {moneyOr(attr!.volumeUsdc)} ·{" "}
                  {attr!.tradeCount?.toLocaleString("en-US") ?? unknown} trades
                </dd>
              </div>
              <div>
                <dt>
                  {cf!.truncated ? "Recent net deposits" : "Net deposits"}
                </dt>
                <dd className={cf!.houseMoney ? "up" : ""}>
                  {cf!.depositCount + cf!.withdrawalCount > 0
                    ? (cf!.netDeposited > 0 ? "+" : "") +
                      money(cf!.netDeposited)
                    : "—"}
                </dd>
                <dd className="stat-note">
                  {cf!.unavailable
                    ? "History unavailable"
                    : cf!.depositCount + cf!.withdrawalCount > 0
                      ? `${money(cf!.totalDeposited)} in · ${money(cf!.totalWithdrawn)} out`
                      : "No cashflows"}
                </dd>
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
                <dd className="stat-note">PnL / total deposited</dd>
              </div>
              <div>
                <dt>
                  {cutOff(data)
                    ? "Recent win rate"
                    : data.closedSkipped || analytics.closedSample.unscored
                      ? "Partial win rate"
                      : "Closed win rate"}
                </dt>
                <dd>
                  {!data.closedUnavailable && analytics.winRatePct != null
                    ? analytics.winRatePct + "%"
                    : "—"}
                </dd>
                <dd className="stat-note">
                  {data.closedUnavailable
                    ? "History unavailable"
                    : data.closedEdgeUnknown
                      ? "Unknown period"
                      : analytics.closedSample.decided > 0
                        ? `${analytics.wins}W–${analytics.losses}L` +
                          (analytics.profitFactor !== null
                            ? ` · PF ${analytics.profitFactor === Infinity ? "∞" : analytics.profitFactor}`
                            : "")
                        : "No decided positions"}
                </dd>
              </div>
            </dl>

            {incomplete && (
              <div className="notice" role="status">
                Some wallet data is unavailable.{" "}
                <button
                  onClick={() => profile.refetch()}
                  disabled={profile.isFetching}
                >
                  Retry
                </button>
              </div>
            )}
            <DataCoverage
              data={data}
              analytics={analytics}
              updatedAt={Math.floor(profile.dataUpdatedAt / 1000)}
            />
            <div
              className="tabs dossier-tabs"
              role="group"
              aria-label="Wallet sections"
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
                else if (e.key === "ArrowRight")
                  next = (i + 1) % buttons.length;
                else if (e.key === "Home") next = 0;
                else if (e.key === "End") next = buttons.length - 1;
                else return;
                e.preventDefault();
                buttons[next].focus({ preventScroll: true });
                buttons[next].click();
              }}
            >
              {(
                [
                  ["overview", "Overview"],
                  ["fees", "Fees & Rewards"],
                  [
                    "deposits",
                    cf!.unavailable
                      ? "Deposits"
                      : `Deposits (${cf!.depositCount + cf!.withdrawalCount}${cf!.truncated ? "+" : ""})`,
                  ],
                  [
                    "positions",
                    data.openUnavailable
                      ? "Open"
                      : `Open (${openPositions.length}${data.openTruncated ? "+" : ""})`,
                  ],
                  [
                    "closed",
                    data.closedUnavailable
                      ? "Closed"
                      : `Closed (${closedPositions.length}${data.closedTruncated ? "+" : ""})`,
                  ],
                ] as const
              ).map(([id, text]) => (
                <button
                  key={id}
                  aria-pressed={tab === id}
                  onClick={() => selectTab(id)}
                >
                  {text}
                </button>
              ))}
            </div>

            <div key={tab} className="tab-content tab-stage">
              {tab === "overview" && (
                <div className="dossier-overview">
                  <EquityChart
                    key={canChartDeposits ? "both" : "pnl"}
                    points={data.historyUnavailable ? [] : data.equityCurve}
                    cashflows={canChartDeposits ? data.cashflows : []}
                  />

                  <div className="dossier-grid">
                    <section className="subcard">
                      <h3>PnL attribution (all-time)</h3>
                      <dl className="attrib-list">
                        {[
                          ["Gross trading PnL", attr!.tradePnl],
                          ["Fees burned (net)", attr!.feesPaid],
                          ["Maker rebates", attr!.makerRebate],
                          ["Taker rebates", attr!.takerRebate],
                          ["LP rewards", attr!.rewardIncome],
                          ["Balance yield", attr!.yieldIncome],
                          ...(attr!.referralIncome
                            ? [["Referral income", attr!.referralIncome]]
                            : []),
                          ["Net economic PnL", attr!.economicPnl],
                        ].map(([name, val]) => {
                          const numVal = val as number | null;
                          const isTotal = name === "Net economic PnL";
                          return (
                            <div
                              key={String(name)}
                              className={isTotal ? "attrib-total" : ""}
                            >
                              <dt>{name}</dt>
                              <dd className={"mono " + amountTone(numVal)}>
                                {signedDollars(numVal)}
                              </dd>
                            </div>
                          );
                        })}
                      </dl>
                    </section>

                    <section className="subcard">
                      <h3>Risk profile</h3>
                      <dl className="dna-grid">
                        <div>
                          <dt>Peak PnL</dt>
                          <dd className="mono up">
                            {hasPnlCurve ? money(analytics.peakEquity) : "—"}
                          </dd>
                        </div>
                        <div>
                          <dt>Max drawdown</dt>
                          <dd className="mono down">
                            {hasPnlCurve
                              ? money(-analytics.maxDrawdownUsd)
                              : "—"}
                          </dd>
                        </div>
                        <div>
                          <dt>Biggest single win</dt>
                          <dd className={"mono " + amountTone(data.biggestWin)}>
                            {signedMoney(data.biggestWin)}
                          </dd>
                        </div>
                        <div>
                          <dt title="Share of completed UTC days with a PnL change that ended in profit">
                            Profitable days
                          </dt>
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
                          <span className="muted">
                            Cash available on Polygon
                          </span>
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

              {tab === "fees" && feeSummary && (
                <FeesRewardsTab
                  wallet={wallet}
                  summary={feeSummary}
                  attribution={attr!}
                  payouts={data.payoutsUnavailable ? [] : (data.payouts ?? [])}
                  payoutsTruncated={Boolean(data.payoutsTruncated)}
                  payoutsUnavailable={data.payoutsUnavailable}
                  historyUnavailable={data.historyUnavailable}
                  takerTier={data.takerTier}
                  takerTierName={data.takerTierName}
                  weightedVolume={data.weightedVolume}
                />
              )}
              {tab === "deposits" &&
                (cf!.unavailable ? (
                  <p>Deposit history unavailable</p>
                ) : (
                  <DepositsTab
                    wallet={wallet}
                    cashflows={data.cashflows}
                    summary={cf!}
                  />
                ))}
              {tab === "positions" &&
                (data.openUnavailable ? (
                  <p>Open positions unavailable</p>
                ) : (
                  <>
                    {data.openTruncated && (
                      <p className="muted">
                        Showing the first {openPositions.length} open positions.
                      </p>
                    )}
                    <PositionsTable rows={openPositions} {...access} />
                  </>
                ))}
              {tab === "closed" &&
                (data.closedUnavailable ? (
                  <p>Closed positions unavailable</p>
                ) : (
                  <>
                    {data.closedTruncated && (
                      <p className="muted">
                        {data.closedEdgeUnknown
                          ? "The feed cut this list off and some dates are missing, so win rate and profit factor are unavailable."
                          : `Win rate and profit factor use ${analytics.closedSample.decided} decided positions from this list.`}
                      </p>
                    )}
                    <PositionsTable rows={closedPositions} closed {...access} />
                  </>
                ))}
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
            <div className="notice">
              Full profile unavailable. Showing up to 50 open positions.{" "}
              <button
                disabled={profile.isFetching}
                onClick={() => profile.refetch()}
              >
                Retry
              </button>
            </div>
            <dl className="wallet-stats">
              <div>
                <dt>Open positions</dt>
                <dd>{openPositions.length}</dd>
              </div>
              <div>
                <dt>Value shown</dt>
                <dd>{money(fallbackSummary.value)}</dd>
              </div>
              <div>
                <dt>Unrealized PnL</dt>
                <dd
                  className={
                    fallbackSummary.pnl ? amountTone(fallbackSummary.pnl) : ""
                  }
                >
                  {signedMoney(fallbackSummary.pnl)}
                </dd>
                {fallbackSummary.priced < openPositions.length && (
                  <dd className="stat-note">
                    From {fallbackSummary.priced} of {openPositions.length}{" "}
                    positions
                  </dd>
                )}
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
            <PositionsTable rows={openPositions} {...access} />
          </>
        ) : (
          <div className="empty">
            <p>Unable to load this profile</p>
            <button
              className="control"
              disabled={profile.isFetching}
              onClick={() => profile.refetch()}
            >
              Retry
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
