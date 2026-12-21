import { useEffect, useId, useRef, useState } from "react";
import { useHistory } from "./api";
import {
  clock,
  date,
  day,
  pct,
  ticks,
  windowPoints,
  type Market,
  type Point,
  type Range,
} from "./market";

export function Spark({ m, sample }: { m: Market; sample: boolean }) {
  const host = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries.at(-1)!.isIntersecting),
      { rootMargin: "160px" },
    );
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  const { data } = useHistory(visible ? m : undefined, sample);
  if (!data?.length)
    return (
      <span ref={host} className="spark">
        —
      </span>
    );
  const points = windowPoints(data, 7, data.at(-1)![0]);
  if (points.length < 2)
    return (
      <span ref={host} className="spark">
        —
      </span>
    );
  const prices = points.map((p) => p[1]),
    low = Math.min(...prices),
    high = Math.max(...prices);
  const last = points.at(-1)!;
  const path = points
    .map(([t, p]) =>
      [
        ((t - points[0][0]) / (last[0] - points[0][0])) * 96,
        high === low ? 14 : 25 - (22 * (p - low)) / (high - low),
      ].join(","),
    )
    .join(" ");
  return (
    <span ref={host} className="spark">
      <svg
        className={
          "spark " +
          (last[1] === prices[0] ? "" : last[1] > prices[0] ? "up" : "down")
        }
        viewBox="0 0 96 28"
        aria-label={
          "7 day trend from " + pct(prices[0], 2) + " to " + pct(last[1], 2)
        }
        role="img"
      >
        <polyline
          stroke="currentColor"
          fill="none"
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={path}
        />
      </svg>
    </span>
  );
}

export function Chart({
  series,
  comparison,
  range,
}: {
  series: Point[];
  comparison?: Point[];
  range: Range;
}) {
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const [width, setWidth] = useState(680);
  const [cursor, setCursor] = useState<number>();
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(200, entry.contentRect.width)),
    );
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  const end = Math.max(series.at(-1)?.[0] ?? 0, comparison?.at(-1)?.[0] ?? 0);
  const points = windowPoints(series, range, end);
  const other = windowPoints(comparison ?? [], range, end);
  if (points.length < 2)
    return (
      <div ref={box} className="chart empty">
        Too few observations in this period
      </div>
    );
  const last = points.at(-1)!;
  const start = Math.min(points[0][0], other[0]?.[0] ?? end);
  const labels = ticks([...points, ...other].map((p) => p[1]));
  const height = width < 500 ? 208 : 240;
  const w = width - 64,
    h = height - 44;
  const x = (t: number) => 2 + ((t - start) / (end - start)) * (w - 2);
  const y = (p: number) =>
    12 + (1 - (p - labels[0]) / (labels.at(-1)! - labels[0])) * h;
  const line = (data: Point[]) =>
    data
      .map(
        ([t, p], i) =>
          (i ? "L" : "M") + x(t).toFixed(2) + " " + y(p).toFixed(2),
      )
      .join("");
  const line1 = line(points);
  const hovering = cursor !== undefined && points[cursor];
  const current = hovering || last;
  const cx = x(current[0]),
    cy = y(current[1]);
  const closest = (rows: Point[], t: number) =>
    rows.reduce((best, row) =>
      Math.abs(row[0] - t) < Math.abs(best[0] - t) ? row : best,
    );
  const nearest = other.length ? closest(other, current[0]) : null;
  const second =
    nearest && Math.abs(nearest[0] - current[0]) <= 3600 ? nearest : null;
  const intraday = end - start <= day * 1.1;
  const labelCount = Math.min(
    width < 500 ? 4 : range === 7 ? 8 : 7,
    intraday ? 7 : Math.round((end - start) / day) + 1,
  );
  return (
    <div
      ref={box}
      className="chart"
      role="slider"
      aria-label="Price history, use arrow keys to inspect"
      aria-valuemin={0}
      aria-valuemax={points.length - 1}
      aria-valuenow={cursor ?? points.length - 1}
      aria-valuetext={
        date(current[0]) +
        " " +
        clock(current[0]) +
        " UTC " +
        pct(current[1], 2)
      }
      tabIndex={0}
      onBlur={() => setCursor(undefined)}
      onKeyDown={(e) => {
        if (
          ["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(e.key)
        ) {
          e.preventDefault();
          const i = cursor ?? points.length - 1;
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
                        i + (e.key === "ArrowRight" ? 1 : -1),
                      ),
                    ),
          );
        }
      }}
      onPointerLeave={() => setCursor(undefined)}
      onPointerMove={(e) => {
        const left = e.currentTarget.getBoundingClientRect().left;
        const t = start + ((end - start) * (e.clientX - left - 2)) / (w - 2);
        setCursor(points.indexOf(closest(points, t)));
      }}
    >
      <svg width="100%" height={height} aria-hidden="true">
        <title>
          Last historical price · {date(last[0])} {clock(last[0])} UTC
        </title>
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="var(--series)" stopOpacity=".33" />
            <stop offset="1" stopColor="var(--series)" stopOpacity=".015" />
          </linearGradient>
        </defs>
        {labels.map((v, i) => (
          <g key={i}>
            <line
              x2={w}
              y1={y(v)}
              y2={y(v)}
              className="gridline"
              strokeDasharray="3 4"
            />
            {Math.abs(y(v) - y(last[1])) > 19 && (
              <text x={width - 2} y={y(v) + 4} textAnchor="end">
                {pct(v)}
              </text>
            )}
          </g>
        ))}
        {Array.from({ length: labelCount }, (_, i) => {
          const t = start + (i * (end - start)) / (labelCount - 1);
          return (
            <text
              key={i}
              x={x(t)}
              y={height - 3}
              textAnchor={
                !i ? "start" : i === labelCount - 1 ? "end" : "middle"
              }
            >
              {intraday ? clock(t).slice(0, 5) : date(t)}
            </text>
          );
        })}
        <path
          d={
            line1 +
            "L" +
            x(last[0]) +
            " " +
            (h + 14) +
            "H" +
            x(points[0][0]) +
            "Z"
          }
          fill={"url(#" + id + ")"}
        />
        <path d={line1} className="series" stroke="var(--series)" />
        {other.length > 1 && (
          <path d={line(other)} className="series" stroke="var(--compare)" />
        )}
        <line
          x2={w + 8}
          y1={y(last[1])}
          y2={y(last[1])}
          stroke="var(--series)"
          strokeOpacity=".6"
          strokeDasharray="4 4"
        />
        <rect
          fill="var(--tag)"
          x={w + 8}
          y={y(last[1]) - 11}
          width={56}
          height={22}
          rx="5"
        />
        <text
          x={w + 36}
          y={y(last[1]) + 4}
          textAnchor="middle"
          className="end-label"
        >
          {pct(last[1])}
        </text>
        {hovering && (
          <line
            x1={cx}
            x2={cx}
            y1={4}
            y2={h + 16}
            stroke="var(--muted)"
            strokeDasharray="3 3"
          />
        )}
        <circle
          cx={cx}
          cy={cy}
          r="5"
          stroke="var(--panel)"
          strokeWidth="2"
          fill="var(--series)"
        />
        {second && (
          <circle
            cx={x(second[0])}
            cy={y(second[1])}
            r="5"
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
              Math.min(width - 156, cx + (cx > w / 2 ? -160 : 12)),
            ),
            top: cy > 96 ? 12 : height - 100,
          }}
        >
          {date(current[0])} · {clock(current[0]).slice(0, 5)} UTC
          <b>
            <i />
            {pct(current[1], 2)}
          </b>
          {second && Math.abs(second[0] - current[0]) <= 3600 && (
            <b>
              <i className="compare-dot" />
              {pct(second[1], 2)}
            </b>
          )}
        </div>
      )}
    </div>
  );
}
