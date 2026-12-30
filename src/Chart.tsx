import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import { chartPointer } from "./chartPointer";
import { useHistory } from "./api";
import {
  clock,
  closestPoint,
  date,
  day,
  delta,
  formatOdds,
  pct,
  pointNear,
  ticks,
  windowPoints,
  type Market,
  type OddsFormat,
  type Point,
  type Range,
} from "./market";

const sparkCallbacks = new WeakMap<Element, () => void>();
let sparkObserver: IntersectionObserver | null = null;

function observeSpark(el: Element, onVisible: () => void) {
  if (!sparkObserver) {
    sparkObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const cb = sparkCallbacks.get(entry.target);
          sparkObserver?.unobserve(entry.target);
          sparkCallbacks.delete(entry.target);
          cb?.();
        }
      },
      { rootMargin: "160px" },
    );
  }
  sparkCallbacks.set(el, onVisible);
  sparkObserver.observe(el);
  return () => {
    sparkObserver?.unobserve(el);
    sparkCallbacks.delete(el);
  };
}

export const Spark = memo(function Spark({
  m,
  sample,
}: {
  m: Market;
  sample: boolean;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    return observeSpark(el, () => setVisible(true));
  }, []);
  const { data } = useHistory(visible ? m : undefined, sample, false, false);
  const spark = useMemo(() => {
    if (!data?.length) return null;
    const points = windowPoints(data, 7, data.at(-1)![0]);
    if (points.length < 2) return null;
    let low = Infinity;
    let high = -Infinity;
    for (const [, p] of points) {
      if (p < low) low = p;
      if (p > high) high = p;
    }
    const first = points[0];
    const last = points.at(-1)!;
    const span = Math.max(1, last[0] - first[0]);
    const path = points
      .map(([t, p]) =>
        [
          (((t - first[0]) / span) * 96).toFixed(1),
          (high === low ? 14 : 25 - (22 * (p - low)) / (high - low)).toFixed(1),
        ].join(","),
      )
      .join(" ");
    return {
      path,
      firstPrice: first[1],
      lastPrice: last[1],
      tone: last[1] === first[1] ? "" : last[1] > first[1] ? "up" : "down",
    };
  }, [data]);

  if (!spark)
    return (
      <span ref={host} className="spark muted">
        —
      </span>
    );

  return (
    <span ref={host} className="spark">
      <svg
        className={"spark " + spark.tone}
        viewBox="0 0 96 28"
        aria-label={
          "7 day trend from " +
          pct(spark.firstPrice, 2) +
          " to " +
          pct(spark.lastPrice, 2)
        }
        role="img"
      >
        <polyline
          stroke="currentColor"
          fill="none"
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={spark.path}
        />
      </svg>
    </span>
  );
});

export const Chart = memo(function Chart({
  series,
  comparison,
  tolerance = 0,
  range,
  oddsFormat = "pct",
}: {
  series: Point[];
  comparison?: Point[];
  /** Largest time gap between two points shown as one moment. */
  tolerance?: number;
  range: Range;
  oddsFormat?: OddsFormat;
}) {
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const [width, setWidth] = useState(680);
  const [cursor, setCursor] = useState<number>();

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(200, Math.round(entry.contentRect.width))),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const geometry = useMemo(() => {
    const end = series.at(-1)?.[0] ?? 0;
    const points = windowPoints(series, range, end);
    const other = comparison ?? [];
    if (points.length < 2) return null;

    const last = points.at(-1)!;
    const first = points[0];
    const start = Math.min(first[0], other[0]?.[0] ?? end);
    const labels = ticks([...points, ...other].map((p) => p[1]));
    const height = width < 500 ? 216 : 256;
    const w = width - 64;
    const h = height - 56;
    const timeSpan = Math.max(1, end - start);
    const valSpan = Math.max(1e-6, labels.at(-1)! - labels[0]);
    const x = (t: number) => 2 + ((t - start) / timeSpan) * (w - 2);
    const y = (p: number) => 16 + (1 - (p - labels[0]) / valSpan) * h;
    const buildLine = (data: Point[]) =>
      data
        .map(
          ([t, p], i) =>
            (i ? "L" : "M") + x(t).toFixed(2) + " " + y(p).toFixed(2),
        )
        .join("");
    const line1 = buildLine(points);
    const line2 = other.length > 1 ? buildLine(other) : "";
    const area1 =
      line1 +
      "L" +
      x(last[0]).toFixed(2) +
      " " +
      (h + 18) +
      "H" +
      x(first[0]).toFixed(2) +
      "Z";

    let hi = points[0];
    let lo = points[0];
    for (const pt of points) {
      if (pt[1] > hi[1]) hi = pt;
      if (pt[1] < lo[1]) lo = pt;
    }

    const intraday = end - start <= day * 1.1;
    const labelCount =
      end === start
        ? 1
        : Math.min(
            width < 500 ? 4 : range === 7 ? 8 : 7,
            intraday ? 7 : Math.round((end - start) / day) + 1,
          );
    const xLabels = Array.from({ length: labelCount }, (_, i) => {
      const t = start + (i * (end - start)) / Math.max(1, labelCount - 1);
      return {
        x: x(t),
        text: intraday ? clock(t).slice(0, 5) : date(t),
        anchor: (!i ? "start" : i === labelCount - 1 ? "end" : "middle") as
          "start" | "middle" | "end",
      };
    });

    return {
      points,
      other,
      first,
      last,
      start,
      end,
      labels,
      height,
      w,
      h,
      x,
      y,
      line1,
      line2,
      area1,
      hi,
      lo,
      xLabels,
    };
  }, [series, comparison, range, width]);

  if (!geometry)
    return (
      <div ref={box} className="chart empty">
        Too few observations in this period
      </div>
    );

  const {
    points,
    other,
    first,
    last,
    start,
    end,
    labels,
    height,
    w,
    h,
    x,
    y,
    line1,
    line2,
    area1,
    hi,
    lo,
    xLabels,
  } = geometry;

  const index = Math.min(points.length - 1, cursor ?? points.length - 1);
  const hovering = cursor !== undefined && points[index];
  const current = hovering || last;
  const cx = x(current[0]);
  const cy = y(current[1]);

  const second = pointNear(other, current[0], tolerance);
  const periodDiff = current[1] - first[1];
  const showExtrema = !hovering && hi[1] - lo[1] >= 0.025;

  return (
    <div
      ref={box}
      className="chart"
      role="slider"
      aria-label="Price history, use arrow keys to inspect"
      aria-valuemin={0}
      aria-valuemax={points.length - 1}
      aria-valuenow={index}
      aria-valuetext={
        date(current[0]) +
        " " +
        clock(current[0]) +
        " UTC " +
        formatOdds(current[1], oddsFormat)
      }
      tabIndex={0}
      onBlur={() => setCursor(undefined)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && cursor === undefined) return;
        if (
          [
            "ArrowLeft",
            "ArrowRight",
            "ArrowDown",
            "ArrowUp",
            "Home",
            "End",
            "Escape",
          ].includes(e.key)
        ) {
          e.preventDefault();
          setCursor(
            e.key === "Escape"
              ? undefined
              : e.key === "Home"
                ? 0
                : e.key === "End"
                  ? points.length - 1
                  : Math.max(
                      0,
                      Math.min(
                        points.length - 1,
                        index +
                          (e.key === "ArrowRight" || e.key === "ArrowUp"
                            ? 1
                            : -1),
                      ),
                    ),
          );
        }
      }}
    >
      <svg
        width="100%"
        height={height}
        aria-hidden="true"
        {...chartPointer((px) => {
          if (px === null) return setCursor(undefined);
          const t = start + ((end - start) * (px - 2)) / (w - 2);
          setCursor(closestPoint(points, t, (p) => p[0]));
        })}
      >
        <title>
          Last historical price · {date(last[0])} {clock(last[0])} UTC
        </title>
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="var(--series)" stopOpacity=".14" />
            <stop offset="1" stopColor="var(--series)" stopOpacity=".005" />
          </linearGradient>
        </defs>
        {labels.map((v, i) => (
          <g key={i}>
            <line
              x2={w}
              y1={y(v)}
              y2={y(v)}
              className="gridline"
              strokeDasharray="2 4"
            />
            {Math.abs(y(v) - y(current[1])) > 19 && (
              <text x={width - 2} y={y(v) + 4} textAnchor="end">
                {formatOdds(v, oddsFormat)}
              </text>
            )}
          </g>
        ))}
        {xLabels.map((lbl, i) => (
          <text key={i} x={lbl.x} y={height - 4} textAnchor={lbl.anchor}>
            {lbl.text}
          </text>
        ))}
        <path d={area1} fill={"url(#" + id + ")"} />
        <path d={line1} className="series" stroke="var(--series)" />
        {line2 && <path d={line2} className="series" stroke="var(--compare)" />}
        {showExtrema && (
          <g className="extrema">
            <circle cx={x(hi[0])} cy={y(hi[1])} r="2.5" fill="var(--up)" />
            <text
              x={Math.min(w - 28, Math.max(24, x(hi[0])))}
              y={Math.max(10, y(hi[1]) - 6)}
              textAnchor="middle"
              className="extrema-label"
            >
              H {formatOdds(hi[1], oddsFormat)}
            </text>
            <circle cx={x(lo[0])} cy={y(lo[1])} r="2.5" fill="var(--down)" />
            <text
              x={Math.min(w - 28, Math.max(24, x(lo[0])))}
              y={y(lo[1]) + 16}
              textAnchor="middle"
              className="extrema-label"
            >
              L {formatOdds(lo[1], oddsFormat)}
            </text>
          </g>
        )}
        <line
          x2={w + 8}
          y1={y(current[1])}
          y2={y(current[1])}
          stroke={hovering ? "var(--secondary)" : "var(--series)"}
          strokeOpacity=".55"
          strokeDasharray="3 4"
        />
        <rect
          fill={hovering ? "var(--raised)" : "var(--tag)"}
          stroke={hovering ? "var(--line)" : "none"}
          x={w + 8}
          y={y(current[1]) - 11}
          width={56}
          height={22}
          rx="4"
        />
        <text
          x={w + 36}
          y={y(current[1]) + 4}
          textAnchor="middle"
          className={hovering ? "end-label hover-tag" : "end-label"}
        >
          {formatOdds(current[1], oddsFormat)}
        </text>
        {hovering && (
          <line
            x1={cx}
            x2={cx}
            y1={4}
            y2={h + 20}
            stroke="var(--muted)"
            strokeDasharray="2 3"
          />
        )}
        <circle
          cx={cx}
          cy={cy}
          r="4.5"
          stroke="var(--panel)"
          strokeWidth="2"
          fill="var(--series)"
        />
        {second && (
          <circle
            cx={x(second[0])}
            cy={y(second[1])}
            r="4.5"
            stroke="var(--panel)"
            strokeWidth="2"
            fill="var(--compare)"
          />
        )}
      </svg>
      {hovering && (
        <div
          className="tooltip"
          style={{
            left: Math.max(
              0,
              Math.min(width - 172, cx + (cx > w / 2 ? -176 : 12)),
            ),
            top: cy > 96 ? 12 : height - (second ? 132 : 108),
          }}
        >
          <span className="tooltip-time">
            {date(current[0])} · {clock(current[0]).slice(0, 5)} UTC
          </span>
          <b>
            <i />
            {formatOdds(current[1], oddsFormat)}
            {oddsFormat !== "pct" && (
              <span className="muted"> ({pct(current[1], 1)})</span>
            )}
          </b>
          <span
            className={
              "tooltip-delta " +
              (periodDiff > 0 ? "up" : periodDiff < 0 ? "down" : "muted")
            }
          >
            {delta(periodDiff)} vs start
          </span>
          {second && (
            <>
              <b>
                <i className="compare-dot" />
                {formatOdds(second[1], oddsFormat)}
                {second[0] !== current[0] && (
                  <span className="muted">
                    {" "}
                    at {clock(second[0]).slice(0, 5)}
                  </span>
                )}
              </b>
              <span className="tooltip-delta muted">
                {delta(current[1] - second[1])} between them
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
});
